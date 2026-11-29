-- Turn close-time exceptions into an explicit, idempotent manager recovery.
-- A review is marked complete only after its underlying POS records are fixed.

CREATE OR REPLACE FUNCTION public.resolve_shift_close_review(
  p_review_id uuid,
  p_resolved_by uuid,
  p_action text,
  p_payment_method text DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_review public.shift_close_review_items%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_bill public.bills%ROWTYPE;
  v_live_items integer := 0;
  v_paid numeric := 0;
  v_missing numeric := 0;
  v_charge_amount numeric := NULL;
  v_subtotal numeric := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = p_resolved_by AND active AND role IN ('admin', 'manager')
  ) THEN
    RAISE EXCEPTION 'Manager authorization required';
  END IF;

  SELECT * INTO v_review
  FROM public.shift_close_review_items
  WHERE id = p_review_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Closing review not found'; END IF;
  IF v_review.status <> 'pending' THEN
    RETURN jsonb_build_object('resolved', true, 'already_resolved', true, 'action', v_review.resolution);
  END IF;
  IF v_review.order_id IS NULL THEN RAISE EXCEPTION 'This review has no recoverable order'; END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_review.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original order not found'; END IF;
  SELECT count(*) INTO v_live_items FROM public.order_items
  WHERE order_id = v_order.id AND status <> 'voided';
  SELECT * INTO v_bill FROM public.bills WHERE order_id = v_order.id FOR UPDATE;

  IF p_action = 'empty_order' THEN
    IF v_live_items > 0 THEN RAISE EXCEPTION 'Order has items and cannot be resolved as empty'; END IF;
    IF v_bill.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.payments WHERE bill_id = v_bill.id) THEN
      RAISE EXCEPTION 'Order has a payment and cannot be resolved as empty';
    END IF;
    IF v_bill.id IS NOT NULL THEN
      UPDATE public.bills SET status = 'open', paid_at = NULL,
        quarantined_at = COALESCE(quarantined_at, now())
      WHERE id = v_bill.id;
    END IF;

  ELSIF p_action = 'staff_credit' THEN
    IF p_staff_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.staff WHERE id = p_staff_id AND active) THEN
      RAISE EXCEPTION 'Select an active employee';
    END IF;
    IF v_live_items = 0 THEN RAISE EXCEPTION 'Empty order cannot become staff credit'; END IF;
    IF EXISTS (SELECT 1 FROM public.payments WHERE bill_id = v_bill.id) THEN
      RAISE EXCEPTION 'A payment already exists; resolve it as customer paid';
    END IF;
    IF EXISTS (SELECT 1 FROM public.staff_tab_charges WHERE order_id = v_order.id AND status <> 'voided') THEN
      RAISE EXCEPTION 'Staff credit is already recorded';
    END IF;
    -- A bill synthesized by nonblocking close must no longer count as a paid
    -- customer bill. Keep it for audit but outside sales aggregation.
    IF v_bill.id IS NOT NULL THEN
      UPDATE public.bills SET status = 'open', paid_at = NULL,
        quarantined_at = COALESCE(quarantined_at, now())
      WHERE id = v_bill.id;
    END IF;
    UPDATE public.orders SET source = 'staff_meal', staff_debtor_id = p_staff_id, status = 'open'
    WHERE id = v_order.id;
    SELECT amount INTO v_charge_amount
    FROM public.record_staff_tab_charge(v_order.id, p_resolved_by, NULL, 0);

  ELSIF p_action = 'customer_paid' THEN
    IF p_payment_method NOT IN ('cash', 'qr', 'card', 'gov_qr') THEN
      RAISE EXCEPTION 'Select cash, QR, card or 60/40';
    END IF;
    IF v_live_items = 0 THEN RAISE EXCEPTION 'Empty order cannot be recorded as a sale'; END IF;
    IF v_bill.id IS NULL THEN
      -- An order that had never reached checkout has no Bill. Reconstruct the
      -- minimal undiscounted Bill from its preserved item rows so a manager can
      -- resolve it days later without reopening the historical shift/table.
      SELECT round(COALESCE(sum(qty * unit_price), 0), 2) INTO v_subtotal
      FROM public.order_items
      WHERE order_id = v_order.id AND status <> 'voided';
      IF v_subtotal <= 0 THEN RAISE EXCEPTION 'Order total is zero and cannot be recorded as a sale'; END IF;
      INSERT INTO public.bills(
        order_id, shift_id, subtotal, total, status, cashier_id, vat_mode, vat_rate, vat_amount
      ) VALUES (
        v_order.id, v_order.shift_id, v_subtotal, v_subtotal, 'open', p_resolved_by,
        'inclusive'::public.vat_mode, 7, round(v_subtotal * 7 / 107, 2)
      ) RETURNING * INTO v_bill;
    END IF;
    SELECT COALESCE(sum(amount), 0) INTO v_paid FROM public.payments WHERE bill_id = v_bill.id;
    v_missing := round(GREATEST(0, v_bill.total - v_paid), 2);
    IF v_missing > 0 THEN
      INSERT INTO public.payments(bill_id, method, amount, reference)
      VALUES (v_bill.id, p_payment_method::public.payment_method, v_missing,
        'Recovered from Z-close review ' || v_review.id::text);
    END IF;
    UPDATE public.bills SET status = 'paid', paid_at = COALESCE(paid_at, now()), quarantined_at = NULL
    WHERE id = v_bill.id;
    UPDATE public.orders SET status = 'closed', closed_at = COALESCE(closed_at, now()) WHERE id = v_order.id;

  ELSE
    RAISE EXCEPTION 'Unsupported recovery action';
  END IF;

  UPDATE public.shift_close_review_items SET
    status = 'reviewed', resolved_at = now(), resolved_by = p_resolved_by,
    resolution = p_action, manager_note = NULLIF(btrim(p_note), '')
  WHERE id = v_review.id;

  RETURN jsonb_build_object(
    'resolved', true,
    'already_resolved', false,
    'action', p_action,
    'business_day', v_review.business_day,
    'order_id', v_review.order_id,
    'staff_charge_amount', v_charge_amount,
    'payment_added', CASE WHEN p_action = 'customer_paid' THEN v_missing ELSE 0 END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_shift_close_review(uuid,uuid,text,text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_shift_close_review(uuid,uuid,text,text,uuid,text) TO authenticated;
