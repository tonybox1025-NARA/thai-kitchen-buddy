import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";

type CloseReview = {
  id: string;
  business_day: string;
  kind: string;
  expected_amount: number | null;
  recorded_amount: number | null;
  bill_id: string | null;
  order_id: string | null;
};
type ReviewSummary = { pending_count: number; items: CloseReview[] };
type Resolution = "empty_order" | "staff_credit" | "customer_paid";
type StaffChoice = { id: string; name: string };

const labels: Record<string, { th: string; en: string }> = {
  paid_state_not_finalized: { th: "บันทึกการชำระแล้ว แต่สถานะบิลได้รับการกู้คืนตอนปิดกะ", en: "Payment saved; bill state recovered at closing" },
  payment_record_mismatch: { th: "ยอดบิลและยอดชำระต้องตรวจสอบ", en: "Bill and recorded tender need review" },
  order_not_finalized: { th: "สถานะออเดอร์ได้รับการกู้คืนตอนปิดกะ", en: "Order state recovered at closing" },
  table_state_not_released: { th: "สถานะโต๊ะได้รับการกู้คืนตอนปิดกะ", en: "Table state recovered at closing" },
  loyalty_state_mismatch: { th: "ข้อมูลคะแนนสะสมต้องตรวจสอบ", en: "Loyalty record needs review" },
};

export function ShiftCloseReview() {
  const { staff } = useAuth() as any;
  const { lang } = useI18n();
  const isOwner = staff?.role === "admin" || staff?.role === "manager";
  const [review, setReview] = useState<ReviewSummary>({ pending_count: 0, items: [] });
  const [selected, setSelected] = useState<CloseReview | null>(null);
  const [resolution, setResolution] = useState<Resolution | "">("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [staffId, setStaffId] = useState("");
  const [staffChoices, setStaffChoices] = useState<StaffChoice[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOwner) return;
    void (async () => {
      const { data } = await (supabase as any).rpc("get_shift_close_review_summary");
      if (data) setReview(data as ReviewSummary);
    })();
  }, [isOwner]);

  const openResolver = async (item: CloseReview) => {
    setSelected(item);
    setResolution("");
    setPaymentMethod("");
    setStaffId("");
    const { data } = await supabase.from("staff").select("id,name").eq("active", true).order("name");
    setStaffChoices((data ?? []) as StaffChoice[]);
  };

  const resolveReview = async () => {
    if (!selected || !resolution) return;
    if (resolution === "staff_credit" && !staffId) return;
    if (resolution === "customer_paid" && !paymentMethod) return;
    setSaving(true);
    const { data, error } = await (supabase as any).rpc("resolve_shift_close_review", {
      p_review_id: selected.id,
      p_resolved_by: staff?.id ?? null,
      p_action: resolution,
      p_payment_method: resolution === "customer_paid" ? paymentMethod : null,
      p_staff_id: resolution === "staff_credit" ? staffId : null,
      p_note: null,
    });
    setSaving(false);
    if (error || !data) {
      toast.error(error?.message ?? (lang === "th" ? "แก้ไขรายการไม่สำเร็จ" : "Could not resolve closing record"));
      return;
    }
    setReview((current) => ({
      pending_count: Math.max(0, current.pending_count - 1),
      items: current.items.filter((item) => item.id !== selected.id),
    }));
    setSelected(null);
    toast.success(lang === "th" ? "แก้ไขข้อมูลแล้ว" : "Closing record resolved");
  };

  if (!isOwner || review.pending_count === 0) return null;

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-700 dark:bg-amber-950/30">
      <div className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
        <AlertTriangle className="h-4 w-4" />
        {lang === "th" ? `รายการปิดกะที่ผู้จัดการต้องตรวจสอบ ${review.pending_count} รายการ` : `${review.pending_count} closing record(s) need manager review`}
      </div>
      <div className="mt-3 space-y-2">
        {review.items.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background/90 p-3">
            <div>
              <div className="font-medium">
                {lang === "th" ? "วันทำการ" : "Business day"} {item.business_day} · {labels[item.kind]?.[lang] ?? item.kind}
              </div>
              {item.expected_amount != null && (
                <div className="text-xs text-muted-foreground">
                  {lang === "th" ? "ยอดบิล" : "Bill"} ฿{Number(item.expected_amount).toFixed(2)} · {lang === "th" ? "ยอดชำระที่บันทึก" : "recorded tender"} ฿{Number(item.recorded_amount ?? 0).toFixed(2)}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {item.order_id && (
                <Button asChild size="sm" variant="outline">
                  <Link to="/order/$orderId" params={{ orderId: item.order_id }}>
                    {lang === "th" ? "ดูออเดอร์" : "View order"}<ChevronRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
              )}
              <Button size="sm" onClick={() => void openResolver(item)}>
                {lang === "th" ? "แก้ไข" : "Resolve"}
              </Button>
            </div>
          </div>
        ))}
      </div>
      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open && !saving) setSelected(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{lang === "th" ? "แก้ไขรายการปิดกะ" : "Resolve closing record"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-md bg-muted p-3 text-xs">
              <div className="font-medium">{selected?.business_day}</div>
              {selected?.expected_amount != null && (
                <div>{lang === "th" ? "ยอดบิล" : "Bill total"} ฿{Number(selected.expected_amount).toFixed(2)} · {lang === "th" ? "บันทึกแล้ว" : "recorded"} ฿{Number(selected.recorded_amount ?? 0).toFixed(2)}</div>
              )}
            </div>
            <div className="space-y-2">
              <Label>{lang === "th" ? "เกิดอะไรขึ้น" : "What happened?"}</Label>
              <Select value={resolution} onValueChange={(value) => setResolution(value as Resolution)}>
                <SelectTrigger><SelectValue placeholder={lang === "th" ? "เลือกวิธีแก้ไข" : "Select resolution"} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="empty_order">{lang === "th" ? "โต๊ะว่าง / ไม่มีการขาย" : "Empty order / no sale"}</SelectItem>
                  <SelectItem value="staff_credit">{lang === "th" ? "ลงเครดิตพนักงาน" : "Record as staff credit"}</SelectItem>
                  <SelectItem value="customer_paid">{lang === "th" ? "ลูกค้าชำระเงินแล้ว" : "Customer paid"}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {resolution === "staff_credit" && (
              <div className="space-y-2">
                <Label>{lang === "th" ? "พนักงาน" : "Employee"}</Label>
                <Select value={staffId} onValueChange={setStaffId}>
                  <SelectTrigger><SelectValue placeholder={lang === "th" ? "เลือกพนักงาน" : "Select employee"} /></SelectTrigger>
                  <SelectContent>{staffChoices.map((person) => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {resolution === "customer_paid" && (
              <div className="space-y-2">
                <Label>{lang === "th" ? "วิธีชำระเงิน" : "Payment method"}</Label>
                <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                  <SelectTrigger><SelectValue placeholder={lang === "th" ? "เลือกวิธีชำระ" : "Select tender"} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem><SelectItem value="qr">QR PromptPay</SelectItem>
                    <SelectItem value="card">Card</SelectItem><SelectItem value="gov_qr">60/40</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {lang === "th" ? "ระบบจะแก้ไขข้อมูลออเดอร์ก่อน แล้วจึงปิดการแจ้งเตือน รายการเดิมจะเก็บไว้ตรวจสอบ" : "The order data is repaired before the notice is closed. Original records remain available for audit."}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setSelected(null)}>{lang === "th" ? "ยกเลิก" : "Cancel"}</Button>
            <Button disabled={saving || !resolution || (resolution === "staff_credit" && !staffId) || (resolution === "customer_paid" && !paymentMethod)} onClick={() => void resolveReview()}>
              {saving ? (lang === "th" ? "กำลังแก้ไข…" : "Resolving…") : (lang === "th" ? "ยืนยันและแก้ไข" : "Confirm & resolve")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
