import { createFileRoute, Link } from "@tanstack/react-router";
import { bkkFileStamp } from "@/lib/bkk-time";
import { bkkPresetBounds } from "@/lib/bkk-time";
import { pickerBounds } from "@/lib/bkk-time";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { escapeHtml } from "@/lib/escape-html";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { thb } from "@/lib/format";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import type { DateRange } from "react-day-picker";
import { PencilLine, ArrowRight, ChevronDown, ChevronRight, Download, XCircle, Printer, Search } from "lucide-react";
import { bucketizeQr, parseBuckets, type QrBucketTotal, type QrTimeBucket } from "@/lib/qr-buckets";
import { canPrintDirect, enqueueDurablePrint, preparePayloadForOutbox, type CounterPrintPayload } from "@/lib/counter-printer";
import { shiftIdsFor } from "@/lib/dash-range";
import { bangkokDateKey } from "@/lib/business-day";
import { CASH_DENOMINATIONS as DENOMS } from "@/lib/cash-denominations";
import { CashDenominationGrid as DenomGrid } from "@/components/CashDenominationGrid";
import { closeShiftWithTicket, getShiftCloseBlockers, openShiftSafely, shiftCloseBlockedMessage } from "@/lib/shift-close";
import { localizeError } from "@/lib/localized-error";
import { HistoryRangeBar, type HistoryRange } from "@/components/HistoryRangeBar";
import { ShiftCloseReview } from "@/components/ShiftCloseReview";
import { totalMemberDiscount } from "@/lib/member-discount";
import { ShiftOperatorPicker, type ShiftOperatorName } from "@/components/ShiftOperatorPicker";

export const Route = createFileRoute("/_app/reports")({ component: Reports });

type Shift = {
  id: string;
  business_day: string;
  opened_at: string;
  closed_at: string | null;
  opening_float: number;
  status: "open" | "closed";
  opened_operator_name?: string | null;
  closed_operator_name?: string | null;
};
type StaffTabCollection = { staffName: string; method: "cash" | "qr"; amount: number };
type ReportData = {
  gross: number; net: number; discount: number; member: number;
  coupon: number;
  couponCount: number;
  reviewer: number;
  reviewerCount: number;
  vatIncluded: number; vatAdded: number;
  voids: number; refunds: number; byMethod: Record<string, number>;
  openingFloat: number; bills: number;
  tipTotal: number; // sum of tip_amount on QR payments; payment.amount excludes tip
  cardTipTotal: number; // sum of tip_amount on card payments; also paid out to staff in cash
  cancelledCount: number; // number of cancelled (table-closed) orders this shift
  takeoutTotal: number; // net sales from takeout orders
  staffMealTotal: number; // net sales from staff meal orders
  staffTabCharged: number; // employee consumption put on account this shift
  staffTabDiscount: number; // discount recognized with staff sales this shift
  staffTabCashCollected: number; // staff tabs repaid in cash this shift
  staffTabQrCollected: number; // staff tabs repaid by QR this shift
  staffTabCollections: StaffTabCollection[]; // employee + tender detail for reconciliation
  discountByType: { percent: number; fixed: number; free_item: number; item: number }; // discount amount per type
  discountByStaff: { staffName: string; amount: number; count: number }[]; // who gave how much
  qrByBucket: QrBucketTotal[]; // QR revenue split into the user-defined time windows
  paymentIssues: { billId: string; expected: number; paid: number }[];
};

type AdjPay = {
  payment_id: string; bill_id: string; table_code: string;
  amount: number; tip_amount: number;
  method: "cash" | "qr" | "card" | "gov_qr"; paid_at: string;
};

type BillRow = {
  id: string; paid_at: string; total: number;
  receipt_number: string | null;
  table_code: string;
  payments: { method: string; amount: number; tip_amount: number }[];
};

type ClosedShift = Shift & {
  cash_count: Record<string, number> | null;
  totals: Record<string, unknown> | null;
};

function historicalReport(raw: Record<string, unknown>): ReportData {
  const byMethod = (raw.byMethod ?? {}) as Record<string, number>;
  const discountByType = (raw.discountByType ?? {}) as Partial<ReportData["discountByType"]>;
  return {
    gross: Number(raw.gross ?? 0), net: Number(raw.net ?? 0), discount: Number(raw.discount ?? 0),
    member: Number(raw.member ?? 0), coupon: Number(raw.coupon ?? 0),
    couponCount: Number(raw.couponCount ?? 0),
    reviewer: Number(raw.reviewer ?? 0), reviewerCount: Number(raw.reviewerCount ?? 0),
    vatIncluded: Number(raw.vatIncluded ?? 0), vatAdded: Number(raw.vatAdded ?? 0),
    voids: Number(raw.voids ?? 0), refunds: Number(raw.refunds ?? 0),
    byMethod: { cash: 0, qr: 0, card: 0, gov_qr: 0, ...byMethod },
    openingFloat: Number(raw.openingFloat ?? 0), bills: Number(raw.bills ?? 0),
    tipTotal: Number(raw.tipTotal ?? 0), cardTipTotal: Number(raw.cardTipTotal ?? 0),
    cancelledCount: Number(raw.cancelledCount ?? 0), takeoutTotal: Number(raw.takeoutTotal ?? 0),
    staffMealTotal: Number(raw.staffMealTotal ?? 0), staffTabCharged: Number(raw.staffTabCharged ?? 0),
    staffTabDiscount: Number(raw.staffTabDiscount ?? 0),
    staffTabCashCollected: Number(raw.staffTabCashCollected ?? 0),
    staffTabQrCollected: Number(raw.staffTabQrCollected ?? 0),
    staffTabCollections: (raw.staffTabCollections as StaffTabCollection[] | undefined) ?? [],
    discountByType: {
      percent: Number(discountByType.percent ?? 0), fixed: Number(discountByType.fixed ?? 0),
      free_item: Number(discountByType.free_item ?? 0), item: Number(discountByType.item ?? 0),
    },
    discountByStaff: (raw.discountByStaff as ReportData["discountByStaff"] | undefined) ?? [],
    qrByBucket: (raw.qrByBucket as QrBucketTotal[] | undefined) ?? [],
    paymentIssues: (raw.paymentIssues as ReportData["paymentIssues"] | undefined) ?? [],
  };
}

// Tips are collected electronically (QR / card) but handed to staff in cash, so
// they leave the drawer and reduce the expected cash.
function cashTipsPaidOut(r: ReportData) {
  return (r.tipTotal ?? 0) + (r.cardTipTotal ?? 0);
}

function calcCashSummary(cashCount: Record<number, number>, r: ReportData) {
  const cashTotal = Object.entries(cashCount).reduce((s, [d, c]) => s + Number(d) * (c || 0), 0);
  const expected = r.openingFloat + r.byMethod.cash + r.staffTabCashCollected - r.refunds - cashTipsPaidOut(r);
  return { cashTotal, expected, overShort: cashTotal - expected };
}

function customerDiscount(r: ReportData) {
  return Math.max(0, r.discount - r.staffTabDiscount);
}

function reconciledPaymentTotal(r: ReportData) {
  return r.byMethod.qr + r.byMethod.gov_qr + r.byMethod.card + r.byMethod.cash
    + r.staffTabCharged - r.refunds;
}

function staffCollectionRows(r: ReportData, method?: "cash" | "qr") {
  const details = r.staffTabCollections.filter((item) => !method || item.method === method);
  if (details.length > 0) {
    return details.map((item) => [
      `${item.staffName} (${item.method === "cash" ? "Cash" : "QR"})`,
      thb(item.amount),
    ] as [string, string]);
  }
  return ([
    ...(!method || method === "cash" ? [["Staff tab (Cash)", thb(r.staffTabCashCollected)] as [string, string]] : []),
    ...(!method || method === "qr" ? [["Staff tab (QR)", thb(r.staffTabQrCollected)] as [string, string]] : []),
  ]).filter(([, value]) => value !== thb(0));
}

async function openPrintWindow(
  kind: "X" | "Z",
  r: ReportData,
  shift: Shift,
  counts: Record<number, number>,
  restaurantName: string,
  // When given, the native ticket payload is handed here (to be recorded in the
  // durable outbox) instead of being written straight to the printer.
  sink?: (payload: CounterPrintPayload) => Promise<void>,
  operatorName?: string | null,
) {
  const { cashTotal, expected, overShort } = calcCashSummary(counts, r);
  const row = (l: string, v: string, b = false) =>
    `<tr${b ? ' style="font-weight:700"' : ""}><td>${l}</td><td style="text-align:right">${v}</td></tr>`;
  const denomRows = DENOMS.filter((d) => (counts[d] ?? 0) > 0)
    .map((d) => row(`${d}฿ × ${counts[d]}`, thb(d * counts[d])))
    .join("") || `<tr><td colspan="2" style="color:#888">No denominations entered</td></tr>`;
  const now = new Date();
  if (canPrintDirect()) {
    const rows = (entries: Array<[string, string, boolean?, boolean?]>) =>
      entries.map(([label, value, bold, indent]) => ({ label, value, bold, indent }));
    const sections = [
      { title: "Sales", rows: rows([
        ["Gross sales", thb(r.gross)], ["Customer discount", `- ${thb(customerDiscount(r))}`],
        ...(r.staffTabDiscount > 0 ? [["Staff discount", `- ${thb(r.staffTabDiscount)}`] as [string, string]] : []),
        ["Member discount", `- ${thb(r.member)}`],
        [`Coupon (${r.couponCount} uses)`, `- ${thb(r.coupon)}`],
        ...(r.reviewer > 0 ? [[`Reviewer (${r.reviewerCount})`, `- ${thb(r.reviewer)}`] as [string, string]] : []),
        ...(r.vatIncluded > 0 ? [["VAT (7%) included", thb(r.vatIncluded)] as [string, string]] : []),
        ...(r.vatAdded > 0 ? [["VAT (7%) added", thb(r.vatAdded)] as [string, string]] : []), ["Net sales", thb(r.net), true],
      ]) },
      { title: "Payments", rows: rows([
        ["QR PAYMENT", thb(r.byMethod.qr)],
        ["60/40 PAYMENT", thb(r.byMethod.gov_qr)],
        ["Credit card", thb(r.byMethod.card)],
        ["Cash", thb(r.byMethod.cash)],
        ...(r.staffTabCharged > 0 ? [["Staff credit sales", thb(r.staffTabCharged)] as [string, string]] : []),
        ...(r.refunds > 0 ? [["Cash refunds", `- ${thb(r.refunds)}`] as [string, string]] : []),
        ["Payment total", thb(reconciledPaymentTotal(r)), true],
      ]) },
      ...(r.staffTabCollections.length > 0 || r.staffTabCashCollected > 0 || r.staffTabQrCollected > 0
        ? [{ title: "Staff credit collections (not sales)", rows: rows(staffCollectionRows(r)) }]
        : []),
      { title: "Other", rows: rows([
        ["Voids & Cancellations", thb(r.voids)], ["Refunds total", thb(r.refunds)], ["Bills", String(r.bills)],
        ...(r.cancelledCount > 0 ? [["Cancelled orders", String(r.cancelledCount)] as [string, string]] : []),
        ...(r.takeoutTotal > 0 ? [["Takeout sales", thb(r.takeoutTotal)] as [string, string]] : []),
        ...(r.staffMealTotal > 0 ? [["Staff meal cost", thb(r.staffMealTotal)] as [string, string]] : []),
      ]) },
      { title: "Cash count", rows: rows(DENOMS.filter((d) => (counts[d] ?? 0) > 0).map((d) => [`${d} THB x ${counts[d]}`, thb(d * counts[d])] as [string, string])) },
      { title: "Cash drawer", rows: rows([
        ["Expected", thb(expected), true],
        ["Opening float", thb(r.openingFloat)], ["Cash sales", thb(r.byMethod.cash), true],
        ...staffCollectionRows(r, "cash"),
        ...(cashTipsPaidOut(r) > 0 ? [["Tips paid out (cash)", `- ${thb(cashTipsPaidOut(r))}`] as [string, string]] : []),
        ["Counted", thb(cashTotal)], ["Over / Short", thb(overShort), true],
      ]) },
    ];
    const reportPayload = { kind: "report", restaurant: restaurantName || "Restaurant", report_type: kind, business_day: shift.business_day, printed_at: now.toISOString(), operator_name: kind === "Z" ? operatorName ?? shift.closed_operator_name ?? undefined : undefined, sections } as CounterPrintPayload;
    if (sink) await sink(reportPayload);
    else await enqueueDurablePrint({ jobKey: `${kind.toLowerCase()}-print:${shift.id}:${crypto.randomUUID()}`, printer: "counter", payload: reportPayload, sourceType: kind === "Z" ? "z_reprint" : "x_report", sourceId: shift.id });
    return;
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${kind} Report</title>
<style>body{font-family:ui-sans-serif,system-ui;padding:24px;max-width:480px;margin:auto}h1{font-size:20px;margin:0 0 4px;text-align:center}h2{font-size:14px;margin:16px 0 4px;border-bottom:1px solid #ccc;padding-bottom:2px}table{width:100%;border-collapse:collapse;font-size:13px}td{padding:2px 0}.meta{text-align:center;font-size:12px;color:#555;margin-bottom:8px}</style>
</head><body>
<h1>${escapeHtml(restaurantName) || "Restaurant"}</h1>
<div class="meta">${kind} Report · Business day ${escapeHtml(shift.business_day)}<br/>Printed ${now.toLocaleString(undefined, { timeZone: "Asia/Bangkok" })}</div>
<h2>Sales</h2><table>
${row("Gross sales", thb(r.gross))}
${row("Customer discount", `- ${thb(customerDiscount(r))}`)}
${r.staffTabDiscount > 0 ? row("Staff discount", `- ${thb(r.staffTabDiscount)}`) : ""}
${row("Member discount", `- ${thb(r.member)}`)}
${row(`Coupon (${r.couponCount} uses)`, `- ${thb(r.coupon)}`)}
${r.reviewer > 0 ? row(`Reviewer (${r.reviewerCount})`, `- ${thb(r.reviewer)}`) : ""}
${r.vatIncluded > 0 ? row("VAT (7%) (included)", thb(r.vatIncluded)) : ""}
${r.vatAdded > 0 ? row("VAT (7%) (added)", thb(r.vatAdded)) : ""}
${row("Net sales", thb(r.net), true)}
</table>
<h2>Payments</h2><table>
${row("QR PAYMENT", thb(r.byMethod.qr))}
${row("60/40 PAYMENT", thb(r.byMethod.gov_qr))}
${row("Credit card", thb(r.byMethod.card))}
${row("Cash", thb(r.byMethod.cash))}
${r.staffTabCharged > 0 ? row("Staff credit sales", thb(r.staffTabCharged)) : ""}
${r.refunds > 0 ? row("Cash refunds", `- ${thb(r.refunds)}`) : ""}
${row("Payment total", thb(reconciledPaymentTotal(r)), true)}
</table>
${r.staffTabCollections.length > 0 || r.staffTabCashCollected > 0 || r.staffTabQrCollected > 0 ? `<h2>Staff credit collections (not sales)</h2><table>${staffCollectionRows(r).map(([label, value]) => row(label, value)).join("")}</table>` : ""}
<h2>Other</h2><table>
${row("Voids &amp; Cancellations", thb(r.voids))}
${row("Refunds total", thb(r.refunds))}
${row("Bills", String(r.bills))}
${r.cancelledCount > 0 ? row("Cancelled orders", String(r.cancelledCount)) : ""}
${r.takeoutTotal > 0 ? row("Takeout sales", thb(r.takeoutTotal)) : ""}
${r.staffMealTotal > 0 ? row("Staff meal cost", thb(r.staffMealTotal)) : ""}
</table>
<h2>Cash count</h2><table>${denomRows}</table>
<h2>Cash drawer</h2><table>
${row("Expected", thb(expected), true)}
${row("Opening float", thb(r.openingFloat))}
${row("Cash sales", thb(r.byMethod.cash), true)}
${staffCollectionRows(r, "cash").map(([label, value]) => row(label, value)).join("")}
${cashTipsPaidOut(r) > 0 ? row("Tips paid out (cash)", `- ${thb(cashTipsPaidOut(r))}`) : ""}
${row("Counted", thb(cashTotal))}
${row("Over / Short", thb(overShort), true)}
</table>
${kind === "Z" && (operatorName ?? shift.closed_operator_name) ? `<p style="margin:14px 0 4px;text-align:center;font-weight:700">CLOSED BY / ผู้ปิดกะ: ${escapeHtml(operatorName ?? shift.closed_operator_name ?? "")}</p>` : ""}
<script>window.onload=()=>setTimeout(()=>window.print(),100)</script>
</body></html>`;
  const w = window.open("", "_blank");
  if (w) { w.document.write(html); w.document.close(); }
}

async function printSalesHistoryReport(r: ReportData, shift: Shift, restaurantName: string) {
  const businessDay = bangkokDateKey(new Date(shift.opened_at));
  const rows = (entries: Array<[string, string, boolean?]>) =>
    entries.map(([label, value, bold]) => ({ label, value, bold }));
  const sections = [
    { title: "Sales", rows: rows([
      ["Gross sales", thb(r.gross)],
      ["Discounts", `- ${thb(r.discount + r.member)}`],
      ["Net sales", thb(r.net), true],
      ["Bills", String(r.bills)],
    ]) },
    { title: "Payments", rows: rows([
      ["QR PAYMENT", thb(r.byMethod.qr)],
      ["60/40 PAYMENT", thb(r.byMethod.gov_qr)],
      ["Credit card", thb(r.byMethod.card)],
      ["Cash", thb(r.byMethod.cash)],
      ...(r.staffTabCharged > 0 ? [["Staff credit sales", thb(r.staffTabCharged)] as [string, string]] : []),
      ...(r.refunds > 0 ? [["Refunds", `- ${thb(r.refunds)}`] as [string, string]] : []),
      ["Payment total", thb(reconciledPaymentTotal(r)), true],
    ]) },
    ...(r.qrByBucket.length > 0 ? [{
      title: "KBank QR cutoff",
      rows: rows(r.qrByBucket.map((bucket) => [bucket.label, thb(bucket.net)] as [string, string])),
    }] : []),
    { title: "Other", rows: rows([
      ["Voids & Cancellations", thb(r.voids)],
      ["Cancelled orders", String(r.cancelledCount)],
      ["Refunds", thb(r.refunds)],
    ]) },
  ];

  if (canPrintDirect()) {
    await enqueueDurablePrint({ jobKey: `sales-print:${shift.id}:${crypto.randomUUID()}`, printer: "counter", sourceType: "sales_report", sourceId: shift.id, payload: {
      kind: "report",
      restaurant: restaurantName || "Restaurant",
      report_type: "SALES",
      business_day: businessDay,
      printed_at: new Date().toISOString(),
      sections,
    } as CounterPrintPayload });
    return;
  }

  const htmlRows = (sectionRows: { label: string; value: string; bold?: boolean }[]) => sectionRows
    .map((entry) => `<tr${entry.bold ? ' style="font-weight:700"' : ""}><td>${escapeHtml(entry.label)}</td><td style="text-align:right">${escapeHtml(entry.value)}</td></tr>`)
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Sales Report ${escapeHtml(businessDay)}</title>
<style>body{font-family:ui-sans-serif,system-ui;padding:24px;max-width:480px;margin:auto}h1{font-size:20px;text-align:center;margin:0}.meta{text-align:center;font-size:12px;color:#555;margin:6px 0 12px}h2{font-size:14px;margin:14px 0 4px;border-bottom:1px solid #bbb}table{width:100%;font-size:13px}td{padding:2px 0}</style></head><body>
<h1>${escapeHtml(restaurantName) || "Restaurant"}</h1><div class="meta">Sales Report · Business day ${escapeHtml(businessDay)}</div>
${sections.map((section) => `<h2>${escapeHtml(section.title)}</h2><table>${htmlRows(section.rows)}</table>`).join("")}
<script>window.onload=()=>setTimeout(()=>window.print(),100)</script></body></html>`;
  const printWindow = window.open("", "_blank");
  if (printWindow) { printWindow.document.write(html); printWindow.document.close(); }
}

function Reports() {
  const { staff } = useAuth();
  const { t, lang } = useI18n();
  const [shift, setShift] = useState<Shift | null>(null);
  const [report, setReport] = useState<ReportData | null>(null);
  const [xDlg, setXDlg] = useState(false);
  const [zDlg, setZDlg] = useState(false);
  const [xCashCount, setXCashCount] = useState<Record<number, number>>({});
  const [cashCount, setCashCount] = useState<Record<number, number>>({});
  const [restaurantName, setRestaurantName] = useState("");
  const [qrBuckets, setQrBuckets] = useState<QrTimeBucket[]>([]);
  const [xLoading, setXLoading] = useState(false);
  // Register open flow
  const [openDlg, setOpenDlg] = useState(false);
  const [openCashCount, setOpenCashCount] = useState<Record<number, number>>({});
  const [openOperatorName, setOpenOperatorName] = useState<ShiftOperatorName | "">("");
  const [openStep, setOpenStep] = useState<"operator" | "cash">("operator");
  const [openingShift, setOpeningShift] = useState(false);
  const openingShiftRef = useRef(false);
  const [closeDlg, setCloseDlg] = useState(false);
  const [closeOperatorDlg, setCloseOperatorDlg] = useState(false);
  const [closeOperatorName, setCloseOperatorName] = useState<ShiftOperatorName | "">("");

  // Scenario 2: Z-report payment type adjustment
  const [adjDlg, setAdjDlg] = useState(false);
  const [adjPays, setAdjPays] = useState<AdjPay[]>([]);
  const [adjChanges, setAdjChanges] = useState<Record<string, "cash" | "qr" | "card" | "gov_qr">>({});
  const [adjLoading, setAdjLoading] = useState(false);

  useEffect(() => {
    supabase.from("shifts").select("*").eq("status", "open")
      .order("opened_at", { ascending: false }).limit(1).then(({ data }) => {
      setShift((data?.[0] as Shift) ?? null);
    });
    supabase.from("settings").select("restaurant_name,qr_time_buckets").eq("id", 1).maybeSingle().then(({ data }) => {
      setRestaurantName((data as any)?.restaurant_name ?? "");
      setQrBuckets(parseBuckets((data as any)?.qr_time_buckets));
    });
  }, []);

  const buildReport = async (s: Shift): Promise<ReportData> => {
    const { data: bills } = await supabase.from("bills").select("id,total,subtotal,discount_amount,member_discount_amount,loyalty_discount_amount,vat_amount,vat_mode,order_id").eq("shift_id", s.id).in("status", ["paid", "partial_refund", "refunded"]).not("is_test", "is", true);
    const billIds = (bills ?? []).map((b) => b.id);
    const orderIds = (bills ?? []).map((b) => (b as any).order_id).filter(Boolean) as string[];
    const [{ data: pays }, { data: voids }, { data: refunds }, { data: cancelledOrds }, { data: orderSources }, { data: billDiscs }, { data: itemDiscs }, { data: staffTabActivity, error: staffTabError }] = await Promise.all([
      billIds.length
        ? supabase.from("payments").select("bill_id,method,amount,tip_amount,created_at").in("bill_id", billIds)
        : Promise.resolve({ data: [] as { bill_id: string; method: string; amount: number; tip_amount: number; created_at: string }[], error: null }),
      supabase.from("voids").select("amount").eq("shift_id", s.id),
      supabase.from("refunds").select("amount").eq("shift_id", s.id),
      supabase.from("orders").select("id").eq("shift_id", s.id).eq("status", "cancelled").not("is_test", "is", true),
      orderIds.length
        ? supabase.from("orders").select("id,source").in("id", orderIds)
        : Promise.resolve({ data: [] as { id: string; source: string }[], error: null }),
      billIds.length
        ? (supabase as any).from("bill_discounts").select("type,amount,applied_by,free_item_name").in("bill_id", billIds)
        : Promise.resolve({ data: [] as { type: string; amount: number; applied_by: string | null; free_item_name: string | null }[], error: null }),
      billIds.length
        ? (supabase as any).from("order_item_discounts").select("amount,applied_by").in("bill_id", billIds)
        : Promise.resolve({ data: [] as { amount: number; applied_by: string | null }[], error: null }),
      (supabase as any).rpc("staff_tab_shift_activity", { p_shift_ids: [s.id] }),
    ]);
    if (staffTabError) throw staffTabError;
    const staffTabCharges = (staffTabActivity ?? []).filter((row: any) => row.activity_type === "charge");
    const staffTabSettlements = (staffTabActivity ?? []).filter((row: any) => row.activity_type === "settlement");
    const staffTabGross = (staffTabCharges ?? []).reduce((sum: number, row: any) => sum + Number(row.subtotal ?? row.amount), 0);
    const staffTabDiscount = (staffTabCharges ?? []).reduce((sum: number, row: any) => sum + Number(row.discount_amount ?? 0), 0);
    const gross = (bills ?? []).reduce((x, b) => x + Number(b.subtotal), 0) + staffTabGross;
    const paidTotal = (bills ?? []).reduce((x, b) => x + Number(b.total), 0)
      + (staffTabCharges ?? []).reduce((sum: number, row: any) => sum + Number(row.amount), 0);
    const totalDiscount = (bills ?? []).reduce((x, b) => x + Number(b.discount_amount), 0);
    const member = totalMemberDiscount(bills ?? []);
    const vatIncluded = (bills ?? []).filter((b) => b.vat_mode === "inclusive").reduce((x, b) => x + Number(b.vat_amount ?? 0), 0);
    const vatAdded = (bills ?? []).filter((b) => b.vat_mode === "exclusive").reduce((x, b) => x + Number(b.vat_amount ?? 0), 0);
    const byMethod: Record<string, number> = { cash: 0, qr: 0, gov_qr: 0, card: 0 };
    (pays ?? []).forEach((p) => { byMethod[p.method] = (byMethod[p.method] ?? 0) + Number(p.amount); });
    const tipTotal = (pays ?? []).filter((p) => p.method === "qr").reduce((s, p) => s + Number(p.tip_amount ?? 0), 0);
    const cardTipTotal = (pays ?? []).filter((p) => p.method === "card").reduce((s, p) => s + Number(p.tip_amount ?? 0), 0);

    // QR revenue split into the user-defined time windows. 60/40 is reported separately.
    const qrPays = (pays ?? [])
      .filter((p) => p.method === "qr")
      .map((p) => ({ amount: Number(p.amount), tip: Number(p.tip_amount ?? 0), at: (p as any).created_at ?? "" }));
    const qrByBucket = bucketizeQr(qrPays, qrBuckets);

    // Compute takeout and staff meal totals from bills + order source
    const sourceMap = new Map((orderSources ?? []).map((o) => [o.id, o.source]));
    let takeoutTotal = 0, staffMealTotal = 0;
    for (const b of bills ?? []) {
      const src = sourceMap.get((b as any).order_id ?? "");
      if (src === "takeout") takeoutTotal += Number(b.total);
      else if (src === "staff_meal") staffMealTotal += Number(b.total);
    }

    // Aggregate discount breakdown by type and by staff
    const billDiscRows = (billDiscs as any[] | null) ?? [];
    const discRows = [
      ...billDiscRows,
      ...(((itemDiscs as any[] | null) ?? []).map((row) => ({ ...row, type: "item", free_item_name: null }))),
    ];
    const coupon = billDiscRows.filter((d) => d.free_item_name === "__coupon__").reduce((sum, d) => sum + Number(d.amount), 0);
    const couponCount = billDiscRows.filter((d) => d.free_item_name === "__coupon__").length;
    const reviewerRows = billDiscRows.filter((d) => d.free_item_name === "__reviewer__");
    const reviewer = reviewerRows.reduce((sum, d) => sum + Number(d.amount), 0);
    const reviewerCount = reviewerRows.length;
    const discount = Math.max(0, totalDiscount - coupon - reviewer) + staffTabDiscount;
    const discApplierIds = [...new Set(discRows.map((d) => d.applied_by).filter(Boolean))] as string[];
    const { data: discStaffList } = discApplierIds.length
      ? await supabase.from("staff").select("id,name").in("id", discApplierIds)
      : { data: [] as { id: string; name: string }[] };
    const discStaffMap = new Map((discStaffList ?? []).map((s) => [s.id, s.name]));

    const discountByType = { percent: 0, fixed: 0, free_item: 0, item: 0 };
    const discountByStaffMap = new Map<string, { staffName: string; amount: number; count: number }>();
    for (const d of discRows) {
      if (d.free_item_name === "__coupon__" || d.free_item_name === "__reviewer__") continue;
      discountByType[d.type as keyof typeof discountByType] =
        (discountByType[d.type as keyof typeof discountByType] ?? 0) + Number(d.amount);
      const key = d.applied_by ?? "__unknown__";
      const name = d.applied_by ? (discStaffMap.get(d.applied_by) ?? "—") : "—";
      if (!discountByStaffMap.has(key)) discountByStaffMap.set(key, { staffName: name, amount: 0, count: 0 });
      const entry = discountByStaffMap.get(key)!;
      entry.amount += Number(d.amount);
      entry.count += 1;
    }
    const discountByStaff = [...discountByStaffMap.values()].sort((a, b) => b.amount - a.amount);
    const staffTabCharged = (staffTabCharges ?? []).reduce((sum: number, row: any) => sum + Number(row.amount), 0);
    const staffTabCashCollected = (staffTabSettlements ?? []).filter((row: any) => row.method === "cash").reduce((sum: number, row: any) => sum + Number(row.amount), 0);
    const staffTabQrCollected = (staffTabSettlements ?? []).filter((row: any) => row.method === "qr").reduce((sum: number, row: any) => sum + Number(row.amount), 0);
    const staffTabCollections: StaffTabCollection[] = (staffTabSettlements ?? []).map((row: any) => ({
      staffName: row.staff_name ?? "—",
      method: row.method === "qr" ? "qr" : "cash",
      amount: Number(row.amount),
    }));

    const refundTotal = (refunds ?? []).reduce((x, v) => x + Number(v.amount), 0);
    const paidByBill = new Map<string, number>();
    for (const payment of pays ?? []) {
      paidByBill.set(payment.bill_id, (paidByBill.get(payment.bill_id) ?? 0) + Number(payment.amount));
    }
    const paymentIssues = (bills ?? [])
      .map((paidBill) => ({
        billId: paidBill.id,
        expected: Number(paidBill.total),
        paid: paidByBill.get(paidBill.id) ?? 0,
      }))
      .filter((issue) => Math.abs(issue.paid - issue.expected) > 0.001);
    return {
      gross, net: paidTotal - refundTotal, discount, member, coupon, couponCount, reviewer, reviewerCount, vatIncluded, vatAdded,
      voids: (voids ?? []).reduce((x, v) => x + Number(v.amount), 0),
      refunds: refundTotal,
      byMethod, openingFloat: Number(s.opening_float), bills: (bills ?? []).length,
      tipTotal,
      cardTipTotal,
      cancelledCount: (cancelledOrds ?? []).length,
      takeoutTotal,
      staffMealTotal,
      staffTabCharged,
      staffTabDiscount,
      staffTabCashCollected,
      staffTabQrCollected,
      staffTabCollections,
      discountByType,
      discountByStaff,
      qrByBucket,
      paymentIssues,
    };
  };

  const openTotal = DENOMS.reduce((sum, d) => sum + d * (openCashCount[d] || 0), 0);

  const printOpenSlip = async (s: Shift, counts: Record<number, number>, operatorName: string) => {
    const total = DENOMS.reduce((sum, d) => sum + d * (counts[d] || 0), 0);
    const denomRows = DENOMS.filter((d) => (counts[d] ?? 0) > 0)
      .map((d) => `<tr><td>${d}฿ × ${counts[d]}</td><td style="text-align:right">${thb(d * counts[d])}</td></tr>`)
      .join("") || `<tr><td colspan="2" style="color:#888">—</td></tr>`;
    const when = new Date(s.opened_at ?? new Date().toISOString()).toLocaleString(undefined, { timeZone: "Asia/Bangkok" });
    if (canPrintDirect()) {
      const countRows = DENOMS.filter((d) => (counts[d] ?? 0) > 0)
        .map((d) => ({ label: `${d} THB x ${counts[d]}`, value: thb(d * counts[d]) }));
      await enqueueDurablePrint({ jobKey: `opening:${s.id}:counter:1`, printer: "counter", sourceType: "opening", sourceId: s.id, payload: {
        kind: "report",
        restaurant: restaurantName || "Restaurant",
        report_type: "OPEN",
        business_day: s.business_day,
        printed_at: s.opened_at ?? new Date().toISOString(),
        operator_name: operatorName,
        sections: [{
          title: t("cash_count"),
          rows: [...countRows, { label: t("starting_cash"), value: thb(total), bold: true }],
        }],
      } as CounterPrintPayload });
      return;
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Open Shift</title>
<style>body{font-family:ui-sans-serif,system-ui;padding:24px;max-width:360px;margin:auto}h1{font-size:20px;margin:0 0 4px;text-align:center}h2{font-size:14px;margin:12px 0 4px;border-bottom:1px solid #ccc;padding-bottom:2px}.meta{text-align:center;font-size:12px;color:#555;margin-bottom:10px}table{width:100%;border-collapse:collapse;font-size:13px}td{padding:2px 0}.tot td{border-top:1px solid #000;padding-top:6px;font-size:16px;font-weight:700}</style>
</head><body>
<h1>${escapeHtml(restaurantName) || "Restaurant"}</h1>
<div class="meta">${t("rep_open_slip")} · ${escapeHtml(s.business_day)}<br/>${when}</div>
<h2>${t("cash_count")}</h2>
<table>${denomRows}<tr class="tot"><td>${t("starting_cash")}</td><td style="text-align:right">${thb(total)}</td></tr></table>
<p style="margin:14px 0 4px;text-align:center;font-weight:700">OPENED BY / ผู้เปิดกะ: ${escapeHtml(operatorName)}</p>
<script>window.onload=()=>setTimeout(()=>window.print(),100)</script>
</body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  };

  // Native OPENING tickets are built up-front and committed in the same
  // transaction as the shift, so a printer outage can never lose them.
  const buildOpeningJobs = (counts: Record<number, number>, businessDay: string, operatorName: string) => {
    if (!canPrintDirect()) return [];
    const at = new Date().toISOString();
    const total = DENOMS.reduce((sum, d) => sum + d * (counts[d] || 0), 0);
    const countRows = DENOMS.filter((d) => (counts[d] ?? 0) > 0)
      .map((d) => ({ label: `${d} THB x ${counts[d]}`, value: thb(d * counts[d]) }));
    const base = { kind: "report", restaurant: restaurantName || "Restaurant", report_type: "OPEN", business_day: businessDay, printed_at: at, operator_name: operatorName };
    return [
      { printer: "counter" as const, payload: preparePayloadForOutbox({ ...base, sections: [{ title: t("cash_count"), rows: [...countRows, { label: t("starting_cash"), value: thb(total), bold: true }] }] } as CounterPrintPayload) },
      { printer: "kitchen" as const, payload: preparePayloadForOutbox({ ...base, sections: [{ title: "OPENING PRINTER CHECK", rows: [
        { label: "Kitchen printer", value: "READY", bold: true },
        { label: "เครื่องพิมพ์ครัว", value: "พร้อม", bold: true },
      ] }] } as CounterPrintPayload) },
    ];
  };

  const openShift = async () => {
    if (!openOperatorName) return;
    if (openingShiftRef.current) return;
    openingShiftRef.current = true;
    setOpeningShift(true);
    try {
      const today = bangkokDateKey();
      const counts = openCashCount;
      const result = await openShiftSafely<Shift>({
        openedBy: staff?.id, operatorName: openOperatorName, openingFloat: openTotal, businessDay: today,
        printJobs: buildOpeningJobs(counts, today, openOperatorName),
      });
      setShift(result.shift);
      setOpenDlg(false);
      setOpenCashCount({});
      // Web (no native printer): keep the browser slip for a freshly opened shift.
      if (result.created && !canPrintDirect()) void printOpenSlip(result.shift, counts, openOperatorName).catch(() => {});
      toast.success(t("rep_shift_opened"));
    } catch (error) {
      toast.error(localizeError(error, lang, "load"));
    } finally {
      openingShiftRef.current = false;
      setOpeningShift(false);
    }
  };

  const runX = async () => {
    if (!shift) return;
    setXLoading(true);
    try {
      const r = await buildReport(shift);
      setReport(r);
      setXCashCount({});
      setXDlg(true);
    } catch {
      toast.error(t("rep_load_failed"));
    } finally {
      setXLoading(false);
    }
  };

  const startZ = async () => {
    if (!shift || !closeOperatorName) return;
    try {
      const blockers = await getShiftCloseBlockers(shift.id);
      const r = await buildReport(shift);
      setReport(r);
      setCashCount({});
      setZDlg(true);
      const reviewCount = Number(blockers.manager_review_count ?? 0);
      if (reviewCount > 0) {
        toast.info(`Manager review saved: ${reviewCount}. Staff action is not required.`, { duration: 8_000 });
      }
    } catch (error) {
      toast.error(localizeError(error, lang, "closeShift"));
    }
  };

  const submitZ = async () => {
    if (!shift || !report) return false;
    return doZ();
  };

  const doZ = async () => {
    if (!shift || !report) return false;
    const { cashTotal, expected, overShort } = calcCashSummary(cashCount, report);
    let closeResult: Awaited<ReturnType<typeof closeShiftWithTicket>> | null = null;
    try {
      let printPayload: unknown = null;
      if (canPrintDirect()) {
        await openPrintWindow("Z", report, shift, cashCount, restaurantName, async (p) => { printPayload = preparePayloadForOutbox(p); }, closeOperatorName);
      }
      const result = await closeShiftWithTicket({
        shiftId: shift.id, closedBy: staff?.id, operatorName: closeOperatorName, cashCount,
        totals: { ...report, cashTotal, expected, overShort },
        printPayload,
      });
      if (!result.closed) {
        if (result.reason === "blocked" && result.blockers) {
          toast.error(shiftCloseBlockedMessage(result.blockers, lang), { duration: 12_000 });
        } else {
          toast.error(localizeError(null, lang, "closeShift"));
        }
        return false;
      }
      closeResult = result;
    } catch (error) {
      toast.error(localizeError(error, lang, "closeShift"));
      return false;
    }
    setZDlg(false); setShift(null); setReport(null); setCloseOperatorName("");
    const reviewCount = Number(closeResult?.manager_review_count ?? 0);
    toast.success(reviewCount > 0
      ? `Shift closed. Manager review saved: ${reviewCount}. Staff action is not required.`
      : t("rep_z_saved"));
    return true;
  };

  const openAdj = async () => {
    if (!shift) return;
    setAdjLoading(true);
    try {
      // Fetch paid bills for this shift
      const { data: bills } = await supabase
        .from("bills").select("id,total,paid_at,order_id")
        .eq("shift_id", shift.id).eq("status", "paid").not("is_test", "is", true).order("paid_at");
      if (!bills?.length) { toast.error(t("rep_no_bills")); return; }

      const billIds = bills.map((b) => b.id);
      const orderIds = bills.map((b) => b.order_id).filter(Boolean) as string[];

      // Resolve table codes
      const { data: orders } = await supabase.from("orders").select("id,table_id").in("id", orderIds);
      const tableIds = [...new Set((orders ?? []).map((o) => o.table_id).filter(Boolean))] as string[];
      const { data: tables } = tableIds.length
        ? await supabase.from("restaurant_tables").select("id,code").in("id", tableIds)
        : { data: [] as { id: string; code: string }[] };

      const tableMap = new Map((tables ?? []).map((t) => [t.id, t.code]));
      const orderMap = new Map((orders ?? []).map((o) => [o.id, o.table_id as string]));
      const billOrderMap = new Map(bills.map((b) => [b.id, b.order_id as string]));

      // Fetch payments for those bills
      const { data: pays } = await supabase
        .from("payments").select("id,bill_id,method,amount,tip_amount,created_at")
        .in("bill_id", billIds).order("created_at");

      const list: AdjPay[] = (pays ?? []).map((p) => {
        const bill = bills.find((b) => b.id === p.bill_id);
        const orderId = billOrderMap.get(p.bill_id);
        const tableId = orderId ? orderMap.get(orderId) : undefined;
        const tableCode = tableId ? (tableMap.get(tableId) ?? "—") : "—";
        return {
          payment_id: p.id, bill_id: p.bill_id, table_code: tableCode,
          amount: Number(p.amount), tip_amount: Number(p.tip_amount ?? 0),
          method: p.method as "cash" | "qr" | "card" | "gov_qr",
          paid_at: bill?.paid_at ?? (p.created_at as string),
        };
      });

      setAdjPays(list);
      setAdjChanges({});
      setAdjDlg(true);
    } catch {
      toast.error(t("rep_load_pay_failed"));
    } finally {
      setAdjLoading(false);
    }
  };

  const applyAdj = async () => {
    if (!staff) return;
    const changed = adjPays.filter((p) => adjChanges[p.payment_id] && adjChanges[p.payment_id] !== p.method);
    if (!changed.length) { setAdjDlg(false); return; }
    for (const p of changed) {
      await supabase.from("payments").update({ method: adjChanges[p.payment_id] }).eq("id", p.payment_id);
      await (supabase as any).from("payment_corrections").insert({
        payment_id: p.payment_id, bill_id: p.bill_id,
        corrected_by: staff.id, old_method: p.method,
        new_method: adjChanges[p.payment_id], reason: "Z Report adjustment",
      });
    }
    toast.success(`${changed.length} payment${changed.length > 1 ? "s" : ""} corrected`);
    setAdjDlg(false);
    // Refresh report data with corrected payment methods
    if (shift) { const updated = await buildReport(shift); setReport(updated); }
  };

  const adjSummary = useMemo(() => {
    if (!adjPays.length) return null;
    const before: Record<string, number> = { cash: 0, qr: 0, card: 0 };
    const after: Record<string, number> = { cash: 0, qr: 0, card: 0 };
    for (const p of adjPays) {
      before[p.method] = (before[p.method] ?? 0) + p.amount;
      const m = adjChanges[p.payment_id] ?? p.method;
      after[m] = (after[m] ?? 0) + p.amount;
    }
    const changeCount = adjPays.filter((p) => adjChanges[p.payment_id] && adjChanges[p.payment_id] !== p.method).length;
    return { before, after, changeCount };
  }, [adjPays, adjChanges]);

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">{t("nav_reports")}</h1>

      <Tabs defaultValue="history">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="history">{t("rep_bill_history")}</TabsTrigger>
          <TabsTrigger value="sales_history">Sales History</TabsTrigger>
          <TabsTrigger value="staff_credit">Staff Credit</TabsTrigger>
          <TabsTrigger value="item_sales">{t("item_sales")}</TabsTrigger>
          <TabsTrigger value="cancelled">{t("rep_cancelled")}</TabsTrigger>
          <TabsTrigger value="loyalty_audit">{t("rep_loyalty_audit")}</TabsTrigger>
          <TabsTrigger value="z_history">Z Report History</TabsTrigger>
        </TabsList>

        <TabsContent value="history" className="mt-4">
          <BillHistoryTab />
        </TabsContent>

        <TabsContent value="sales_history" className="mt-4">
          <SalesHistoryTab buildReport={buildReport} restaurantName={restaurantName} />
        </TabsContent>

        <TabsContent value="staff_credit" className="mt-4">
          <StaffReceivablesTab />
        </TabsContent>

        <TabsContent value="item_sales" className="mt-4">
          <ItemSalesTab />
        </TabsContent>

        <TabsContent value="cancelled" className="mt-4">
          <CancelledOrdersTab />
        </TabsContent>
        <TabsContent value="loyalty_audit" className="mt-4">
          <LoyaltyAuditTab />
        </TabsContent>
        <TabsContent value="z_history" className="mt-4">
          <ZReportHistoryTab restaurantName={restaurantName} />
        </TabsContent>
      </Tabs>

      {/* Open register dialog — count starting cash */}
      <Dialog open={openDlg} onOpenChange={setOpenDlg}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("rep_open_register")}</DialogTitle>
          </DialogHeader>
          {openStep === "operator" ? (
            <ShiftOperatorPicker value={openOperatorName} onChange={setOpenOperatorName} />
          ) : (
            <div className="space-y-3">
              <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                OPENED BY / ผู้เปิดกะ: <b>{openOperatorName}</b>
              </div>
              <p className="text-sm text-muted-foreground">{t("rep_count_starting_cash")}</p>
              <DenomGrid cashCount={openCashCount} onChange={setOpenCashCount} />
              <div className="flex items-center justify-between border-t pt-3">
                <span className="font-semibold">{t("starting_cash")}</span>
                <span className="text-xl font-bold tabular-nums">{thb(openTotal)}</span>
              </div>
            </div>
          )}
          <DialogFooter className="pt-2">
            <Button variant="outline" onClick={() => setOpenDlg(false)}>{t("cancel")}</Button>
            {openStep === "operator" ? (
              <Button onClick={() => setOpenStep("cash")} disabled={!openOperatorName}>Continue</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setOpenStep("operator")}>Back</Button>
                <Button onClick={openShift} disabled={openingShift}>
                  {openingShift ? "Opening…" : t("rep_open_and_print")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close register — choose X (mid-shift check) or Z (final close) */}
      <Dialog open={closeDlg} onOpenChange={setCloseDlg}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("rep_close_register")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-1">
            <Button variant="outline" className="h-auto py-4 flex flex-col items-start gap-0.5" disabled={xLoading}
              onClick={() => { setCloseDlg(false); runX(); }}>
              <span className="font-bold">{t("x_report")}</span>
              <span className="text-xs text-muted-foreground font-normal">{t("rep_x_desc")}</span>
            </Button>
            <Button variant="destructive" className="h-auto py-4 flex flex-col items-start gap-0.5"
              onClick={() => { setCloseDlg(false); setCloseOperatorName(""); setCloseOperatorDlg(true); }}>
              <span className="font-bold">{t("z_report")}</span>
              <span className="text-xs opacity-80 font-normal">{t("rep_z_desc")}</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Z close step 1 — identify the employee closing the shift. */}
      <Dialog open={closeOperatorDlg} onOpenChange={setCloseOperatorDlg}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close shift / ปิดกะ</DialogTitle>
          </DialogHeader>
          <ShiftOperatorPicker value={closeOperatorName} onChange={setCloseOperatorName} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseOperatorDlg(false)}>{t("cancel")}</Button>
            <Button variant="destructive" disabled={!closeOperatorName} onClick={() => {
              setCloseOperatorDlg(false);
              void startZ();
            }}>Continue to Z Report</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* X Report dialog */}
      <Dialog open={xDlg} onOpenChange={setXDlg}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("x_report")}</DialogTitle>
          </DialogHeader>
          {report && (
            <div className="space-y-4">
              <ReportCard r={report} />
              <div className="space-y-3">
                <p className="text-sm font-semibold">{t("cash_count")}</p>
                <DenomGrid cashCount={xCashCount} onChange={setXCashCount} />
                <CashSummary r={report} cashCount={xCashCount} overShortLabel={t("over_short")} />
              </div>
            </div>
          )}
          <DialogFooter className="pt-2">
            <Button variant="outline" onClick={() => setXDlg(false)}>{t("cancel")}</Button>
            <Button onClick={() => { if (report && shift) void openPrintWindow("X", report, shift, xCashCount, restaurantName).catch((error) => toast.error(localizeError(error, lang, "print"))); }}>
              Print X Report
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Z Report dialog */}
      <Dialog open={zDlg} onOpenChange={setZDlg}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("z_report")}</DialogTitle>
          </DialogHeader>
          <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
            CLOSED BY / ผู้ปิดกะ: <b>{closeOperatorName}</b>
          </div>
          {report && (
            <div className="space-y-4">
              <ReportCard r={report} />
              <Button variant="outline" className="w-full border-amber-400 text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/30"
                onClick={openAdj} disabled={adjLoading}>
                <PencilLine className="h-4 w-4 mr-2" />
                {adjLoading ? "Loading…" : "Adjust Payment Types"}
              </Button>
              <div className="space-y-3">
                <p className="text-sm font-semibold">{t("cash_count")}</p>
                <DenomGrid cashCount={cashCount} onChange={setCashCount} />
                <CashSummary r={report} cashCount={cashCount} overShortLabel={t("over_short")} />
              </div>
            </div>
          )}
          <DialogFooter className="pt-2">
            <Button variant="outline" onClick={() => setZDlg(false)}>{t("cancel")}</Button>
            <Button onClick={async () => {
              try {
                if (!report || !shift) return;
                const reportToPrint = report;
                const shiftToPrint = shift;
                const cashCountToPrint = cashCount;
                const closed = await submitZ();
                if (closed && !canPrintDirect()) await openPrintWindow("Z", reportToPrint, shiftToPrint, cashCountToPrint, restaurantName, undefined, closeOperatorName);
              } catch (error) {
                toast.error(localizeError(error, lang, "print"));
              }
            }}>
              Print &amp; Close shift
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Adjust Payment Types dialog (Scenario 2) */}
      <Dialog open={adjDlg} onOpenChange={setAdjDlg}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PencilLine className="h-4 w-4" />Adjust Payment Types
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">Admin / Manager only · all changes are logged for audit · totals update after Apply</p>

          {/* Payment rows */}
          <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
            {adjPays.map((p) => {
              const next = adjChanges[p.payment_id] ?? p.method;
              const changed = next !== p.method;
              return (
                <div key={p.payment_id}
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-sm ${changed ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : "bg-card"}`}>
                  <span className="w-10 shrink-0 text-muted-foreground text-xs">
                    {new Date(p.paid_at).toLocaleTimeString([], { timeZone: "Asia/Bangkok",  hour: "2-digit", minute: "2-digit" })}
                  </span>
                  <span className="w-8 shrink-0 font-medium text-xs text-muted-foreground">{p.table_code}</span>
                  <span className="w-20 shrink-0 font-semibold tabular-nums">{thb(p.amount)}</span>
                  {p.tip_amount > 0 && <span className="text-xs text-muted-foreground shrink-0">+tip {thb(p.tip_amount)}</span>}
                  <Select value={next} onValueChange={(v) => setAdjChanges({ ...adjChanges, [p.payment_id]: v as "cash" | "qr" | "card" | "gov_qr" })}>
                    <SelectTrigger className="flex-1 h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">{t("pm_cash")}</SelectItem>
                      <SelectItem value="qr">QR Transfer</SelectItem>
                      <SelectItem value="gov_qr">60/40</SelectItem>
                      <SelectItem value="card">{t("credit_card")}</SelectItem>
                    </SelectContent>
                  </Select>
                  {changed && (
                    <span className="text-xs text-amber-600 shrink-0">{p.method} → {next}</span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Before / After summary */}
          {adjSummary && (
            <div className="rounded-lg border bg-muted/40 p-3 text-sm space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("rep_before_after")}</p>
              <div className="grid grid-cols-3 gap-2 text-center">
                {(["cash", "qr", "gov_qr", "card"] as const).map((m) => {
                  const bef = adjSummary.before[m] ?? 0;
                  const aft = adjSummary.after[m] ?? 0;
                  const diff = aft - bef;
                  return (
                    <div key={m} className={`rounded p-2 ${diff !== 0 ? "bg-amber-100 dark:bg-amber-900/40" : "bg-background"}`}>
                      <p className="text-xs text-muted-foreground capitalize">{m === "qr" ? "QR Transfer" : m === "gov_qr" ? "60/40" : m === "card" ? "Credit card" : "Cash"}</p>
                      <p className="font-semibold tabular-nums">{thb(aft)}</p>
                      {diff !== 0 && (
                        <p className={`text-xs tabular-nums font-medium ${diff > 0 ? "text-green-600" : "text-red-500"}`}>
                          {diff > 0 ? "+" : ""}{thb(diff)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjDlg(false)}>{t("cancel")}</Button>
            <Button onClick={applyAdj} disabled={!adjSummary?.changeCount}>
              Apply {adjSummary?.changeCount ? `${adjSummary.changeCount} correction${adjSummary.changeCount > 1 ? "s" : ""}` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}

function formatBangkokDateTime(iso: string | null) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/**
 * Sums per-shift ReportData produced by the same buildReport used by the daily
 * view. Only raw components are summed; derived values (payment total, total
 * discounts, customer discount) are recomputed by ReportCard from the sums, so
 * nothing is averaged or double-counted.
 */
function mergeReports(reports: ReportData[]): ReportData {
  const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;
  const out = historicalReport({});
  const staffTabs = new Map<string, StaffTabCollection>();
  const byStaff = new Map<string, { staffName: string; amount: number; count: number }>();
  const buckets = new Map<string, QrBucketTotal>();
  const numericKeys = [
    "gross", "net", "discount", "member", "coupon", "couponCount", "reviewer", "reviewerCount", "vatIncluded", "vatAdded", "voids", "refunds",
    "openingFloat", "bills", "tipTotal", "cardTipTotal", "cancelledCount", "takeoutTotal",
    "staffMealTotal", "staffTabCharged", "staffTabDiscount", "staffTabCashCollected", "staffTabQrCollected",
  ] as const;
  for (const r of reports) {
    for (const k of numericKeys) out[k] = add(out[k], Number(r[k] ?? 0));
    for (const [m, v] of Object.entries(r.byMethod)) out.byMethod[m] = add(out.byMethod[m] ?? 0, Number(v ?? 0));
    for (const k of ["percent", "fixed", "free_item", "item"] as const) {
      out.discountByType[k] = add(out.discountByType[k], Number(r.discountByType[k] ?? 0));
    }
    for (const c of r.staffTabCollections) {
      const key = `${c.staffName}|${c.method}`;
      const prev = staffTabs.get(key);
      staffTabs.set(key, { ...c, amount: add(prev?.amount ?? 0, c.amount) });
    }
    for (const s of r.discountByStaff) {
      const prev = byStaff.get(s.staffName);
      byStaff.set(s.staffName, { staffName: s.staffName, amount: add(prev?.amount ?? 0, s.amount), count: (prev?.count ?? 0) + s.count });
    }
    for (const b of r.qrByBucket) {
      const prev = buckets.get(b.label);
      buckets.set(b.label, prev
        ? { ...prev, net: add(prev.net, b.net), tips: add(prev.tips, b.tips), gross: add(prev.gross, b.gross), count: prev.count + b.count }
        : { ...b });
    }
    out.paymentIssues.push(...r.paymentIssues);
  }
  out.staffTabCollections = [...staffTabs.values()];
  out.discountByStaff = [...byStaff.values()];
  out.qrByBucket = [...buckets.values()];
  return out;
}

type PeriodMode = "weekly" | "monthly" | "yearly";

// business_day is a plain YYYY-MM-DD Bangkok business date; compute in UTC to
// avoid any device-timezone shift.
function periodKeyOf(shift: Shift, mode: PeriodMode): string {
  const day = shift.business_day;
  if (mode === "monthly") return day.slice(0, 7);
  if (mode === "yearly") return day.slice(0, 4);
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const weekday = date.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  date.setUTCDate(date.getUTCDate() - (weekday - 1));
  return date.toISOString().slice(0, 10); // Monday business date
}

function weekEndKey(mondayKey: string) {
  const [y, m, d] = mondayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 6)).toISOString().slice(0, 10);
}

function SalesHistoryTab({
  buildReport,
  restaurantName,
}: {
  buildReport: (shift: Shift) => Promise<ReportData>;
  restaurantName: string;
}) {
  const { lang } = useI18n();
  const [mode, setMode] = useState<"daily" | PeriodMode>("daily");
  const [range, setRange] = useState<HistRange>("today");
  const [custom, setCustom] = useState<DateRange | undefined>();
  const labels: Record<"daily" | PeriodMode, [string, string]> = {
    daily: ["รายวัน", "Daily"],
    weekly: ["รายสัปดาห์", "Weekly"],
    monthly: ["รายเดือน", "Monthly"],
    yearly: ["รายปี", "Yearly"],
  };
  return (
    <div className="space-y-3">
      <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg border p-1 sm:inline-flex">
        {(["daily", "weekly", "monthly", "yearly"] as const).map((m) => (
          <Button key={m} size="sm" variant={mode === m ? "default" : "ghost"} onClick={() => setMode(m)}>
            {lang === "th" ? labels[m][0] : labels[m][1]}
          </Button>
        ))}
      </div>
      <HistoryRangeBar range={range} onRange={setRange} custom={custom} onCustom={setCustom} />
      <div className={mode === "daily" ? "" : "hidden"}>
        <DailySalesHistory buildReport={buildReport} restaurantName={restaurantName} range={range} custom={custom} />
      </div>
      {mode !== "daily" && <PeriodSalesHistory key={mode} mode={mode} buildReport={buildReport} range={range} custom={custom} />}
    </div>
  );
}

function PeriodSalesHistory({ mode, buildReport, range, custom }: { mode: PeriodMode; buildReport: (shift: Shift) => Promise<ReportData>; range: HistRange; custom?: DateRange }) {
  const { lang } = useI18n();
  const th = lang === "th";
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [period, setPeriod] = useState<string | null>(null);
  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const reqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const bounds = historyBoundsFor(range, custom);
      if (!bounds) return;
      const ids = await shiftIdsFor(range, bounds);
      const { data, error } = ids.length
        ? await supabase.from("shifts").select("*").in("id", ids).order("opened_at", { ascending: false })
        : { data: [] as Shift[], error: null };
      if (error) toast.error(localizeError(error, lang, "load"));
      const all = (data ?? []) as Shift[];
      if (cancelled) return;
      setShifts(all);
      setListLoading(false);
      const keys = [...new Set(all.map((s) => periodKeyOf(s, mode)))].sort().reverse();
      setPeriod(keys[0] ?? null);
    })();
    return () => { cancelled = true; };
  }, [mode, range, custom, lang]);

  const periods = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (const s of shifts) {
      const k = periodKeyOf(s, mode);
      map.set(k, [...(map.get(k) ?? []), s]);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [shifts, mode]);

  const periodShifts = useMemo(() => periods.find(([k]) => k === period)?.[1] ?? [], [periods, period]);
  const dayCount = useMemo(() => new Set(periodShifts.map((s) => s.business_day)).size, [periodShifts]);

  useEffect(() => {
    if (!period) return;
    const req = ++reqRef.current;
    if (periodShifts.length === 0) { setReport(null); return; }
    setLoading(true);
    void (async () => {
      try {
        const reports = await Promise.all(periodShifts.map((s) => buildReport(s)));
        if (req === reqRef.current) setReport(mergeReports(reports));
      } catch (error) {
        if (req === reqRef.current) { toast.error(localizeError(error, lang, "load")); setReport(null); }
      } finally {
        if (req === reqRef.current) setLoading(false);
      }
    })();
    // buildReport identity changes each parent render; keyed on period/shifts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, periodShifts]);

  const periodLabel = (k: string) => {
    if (mode === "yearly") return th ? `ปี ${Number(k) + 543} (${k})` : k;
    if (mode === "weekly") return `${k} – ${weekEndKey(k)}`;
    const [y, m] = k.split("-").map(Number);
    return new Intl.DateTimeFormat(th ? "th-TH" : "en-GB", { timeZone: "Asia/Bangkok", month: "long", year: "numeric" })
      .format(new Date(Date.UTC(y, m - 1, 15, 5)));
  };
  const subLabel = (k: string) => (mode === "monthly" ? k : mode === "weekly" ? (th ? "จันทร์–อาทิตย์" : "Mon–Sun") : "");
  const title = { weekly: ["ยอดรายสัปดาห์", "Weekly totals"], monthly: ["ยอดรายเดือน", "Monthly totals"], yearly: ["ยอดรายปี", "Yearly totals"] }[mode];
  const openCount = periodShifts.filter((s) => s.status === "open").length;

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-base">{th ? title[0] : title[1]}</CardTitle>
          <p className="text-xs text-muted-foreground">{th ? "จัดกลุ่มตามวันทำการของกะ" : "Grouped by shift business day."}</p>
        </CardHeader>
        <CardContent className="flex gap-2 overflow-x-auto lg:block lg:max-h-[68vh] lg:space-y-2 lg:overflow-y-auto">
          {listLoading && <p className="py-8 text-center text-sm text-muted-foreground">{th ? "กำลังโหลด…" : "Loading…"}</p>}
          {!listLoading && periods.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">{th ? "ไม่พบกะ" : "No register shifts found."}</p>
          )}
          {periods.map(([k, rows]) => (
            <button key={k} type="button" onClick={() => setPeriod(k)}
              className={`shrink-0 rounded-lg border p-3 text-left transition-colors lg:w-full ${period === k ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold whitespace-nowrap">{periodLabel(k)}</span>
                {rows.some((s) => s.status === "open") && <Badge>OPEN</Badge>}
              </div>
              <p className="mt-1 text-xs text-muted-foreground whitespace-nowrap">
                {subLabel(k) ? `${subLabel(k)} · ` : ""}{rows.length} {th ? "กะ" : rows.length === 1 ? "shift" : "shifts"}
              </p>
            </button>
          ))}
        </CardContent>
      </Card>

      <div className="space-y-4">
        {period && (
          <Card>
            <CardContent className="py-4">
              <p className="font-bold">{periodLabel(period)}</p>
              <p className="text-xs text-muted-foreground">
                {th
                  ? `${dayCount} วันทำการ · ${periodShifts.length} กะ · ${openCount ? "รวมกะที่เปิดอยู่ (ยอดถึงปัจจุบัน)" : "ไม่มีกะที่เปิดอยู่"}`
                  : `${dayCount} business day${dayCount === 1 ? "" : "s"} · ${periodShifts.length} shift${periodShifts.length === 1 ? "" : "s"} · ${openCount ? "includes open shift (to date)" : "no open shift"}`}
              </p>
            </CardContent>
          </Card>
        )}
        {loading && <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">{th ? "กำลังโหลด…" : "Loading…"}</CardContent></Card>}
        {!loading && !listLoading && periodShifts.length === 0 && (
          <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">
            {th ? "ไม่มีกะในช่วงนี้" : "No shifts in this period."}
          </CardContent></Card>
        )}
        {!loading && report && periodShifts.length > 0 && (
          <>
            <ReportCard r={report} />
            <SalesTipsCard r={report} />
            {report.qrByBucket.length > 0 && (
              <Card>
                <CardHeader><CardTitle className="text-base">KBank QR cutoff</CardTitle></CardHeader>
                <CardContent className="space-y-1 text-sm">
                  {report.qrByBucket.map((bucket) => <Row key={bucket.label} label={bucket.label} value={thb(bucket.net)} />)}
                  <div className="border-t pt-2"><Row label="QR total" value={thb(report.byMethod.qr)} bold /></div>
                </CardContent>
              </Card>
            )}
            <StaffCreditCard r={report} />
          </>
        )}
      </div>
    </div>
  );
}

type StaffOutstanding = { staff_id: string; staff_name: string; outstanding: number; unpaid_count: number; oldest_charge: string | null };
type StaffChargeDetail = {
  charge_id: string;
  staff_id: string;
  staff_name: string;
  order_number: string | null;
  subtotal: number;
  discount_amount: number;
  amount: number;
  charged_at: string;
};

function StaffOutstandingRows({ rows, charges, expandedStaff, onToggle }: {
  rows: StaffOutstanding[];
  charges: StaffChargeDetail[];
  expandedStaff: Set<string>;
  onToggle: (staffId: string) => void;
}) {
  const { lang } = useI18n();
  const th = lang === "th";

  return rows.map((row) => {
    const expanded = expandedStaff.has(row.staff_id);
    const staffCharges = charges.filter((charge) => charge.staff_id === row.staff_id);
    return (
      <div key={row.staff_id} className="overflow-hidden rounded-lg border">
        <button type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left transition-colors hover:bg-muted/50"
          aria-expanded={expanded} onClick={() => onToggle(row.staff_id)}>
          <span className="flex min-w-0 items-center gap-2 font-medium">
            {expanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
            <span className="min-w-0">
              <span className="block truncate">{row.staff_name}</span>
              <span className="block text-xs font-normal text-muted-foreground">
                {row.unpaid_count} {th ? "รายการ" : "unpaid"}{row.oldest_charge ? ` · ${th ? "เก่าสุด" : "oldest"} ${bangkokDateKey(new Date(row.oldest_charge))}` : ""}
              </span>
            </span>
          </span>
          <span className="shrink-0 text-lg font-bold tabular-nums">{thb(Number(row.outstanding))}</span>
        </button>
        {expanded && (
          <div className="space-y-2 border-t bg-muted/20 p-3">
            {staffCharges.length === 0 ? (
              <p className="text-xs text-muted-foreground">{th ? "ไม่พบรายละเอียดรายการ" : "No charge details found."}</p>
            ) : staffCharges.map((charge) => (
              <div key={charge.charge_id} className="rounded-md border bg-background p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-semibold">{charge.order_number ?? (th ? "รายการพนักงาน" : "Staff charge")}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {new Date(charge.charged_at).toLocaleString(th ? "th-TH" : "en-GB", { timeZone: "Asia/Bangkok" })}
                    </div>
                  </div>
                  <div className="font-bold tabular-nums">{thb(Number(charge.amount))}</div>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                  <span className="text-muted-foreground">{th ? "ยอดก่อนลด" : "Subtotal"}</span>
                  <span className="text-right tabular-nums">{thb(Number(charge.subtotal))}</span>
                  <span className="text-muted-foreground">{th ? "ส่วนลด" : "Discount"}</span>
                  <span className="text-right tabular-nums">{thb(Number(charge.discount_amount))}</span>
                  <span className="font-medium">{th ? "ยอดค้าง" : "Outstanding"}</span>
                  <span className="text-right font-bold tabular-nums">{thb(Number(charge.amount))}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  });
}

function StaffReceivablesTab() {
  const { lang } = useI18n();
  const th = lang === "th";
  const [rows, setRows] = useState<StaffOutstanding[] | null>(null);
  const [charges, setCharges] = useState<StaffChargeDetail[]>([]);
  const [expandedStaff, setExpandedStaff] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    const [{ data: summary, error: summaryError }, { data: details, error: detailsError }] = await Promise.all([
      supabase.rpc("staff_tab_summary"),
      supabase.rpc("staff_tab_unpaid_details"),
    ]);
    if (summaryError || detailsError) {
      setError((summaryError ?? detailsError)?.message ?? "Unable to load staff credit");
      setRows([]);
      setCharges([]);
      return;
    }
    setRows(((summary ?? []) as StaffOutstanding[])
      .filter((row) => Number(row.outstanding) > 0)
      .sort((a, b) => Number(b.outstanding) - Number(a.outstanding)));
    setCharges(((details ?? []) as StaffChargeDetail[]).map((charge) => ({
      ...charge,
      subtotal: Number(charge.subtotal),
      discount_amount: Number(charge.discount_amount),
      amount: Number(charge.amount),
    })));
  };

  useEffect(() => { void load(); }, []);

  const total = (rows ?? []).reduce((sum, row) => sum + Number(row.outstanding || 0), 0);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">{th ? "เครดิตพนักงาน / ลูกหนี้พนักงาน" : "Staff credit / employee receivables"}</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">{th ? "ยอดค้างชำระปัจจุบัน แยกตามพนักงาน" : "Current outstanding balances by employee"}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()}>{th ? "รีเฟรช" : "Refresh"}</Button>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows === null && <p className="text-muted-foreground">{th ? "กำลังโหลด…" : "Loading…"}</p>}
        {error && <p className="text-destructive">{error}</p>}
        {rows && !error && rows.length === 0 && <p className="text-muted-foreground">{th ? "ไม่มียอดค้างชำระของพนักงาน" : "No outstanding staff credit"}</p>}
        {rows && <StaffOutstandingRows rows={rows} charges={charges} expandedStaff={expandedStaff} onToggle={(staffId) => setExpandedStaff((current) => {
          const next = new Set(current);
          if (next.has(staffId)) next.delete(staffId); else next.add(staffId);
          return next;
        })} />}
        {rows && rows.length > 0 && <div className="border-t pt-3"><Row label={th ? "ยอดค้างชำระรวม" : "Total outstanding"} value={thb(total)} bold /></div>}
        <p className="pt-2 text-xs text-muted-foreground">
          {th ? "การรับชำระหรือดูรายการออเดอร์แต่ละรายการ ให้เปิด Tables → Staff tab" : "To collect payment or inspect individual orders, open Tables → Staff tab."}
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Period activity comes straight from ReportData (same per-shift builder as
 * Daily). Outstanding is the existing staff_tab_summary RPC used by POS — a
 * current snapshot, independent of the selected period.
 */
function StaffCreditCard({ r }: { r: ReportData }) {
  const { lang } = useI18n();
  const th = lang === "th";
  const [rows, setRows] = useState<StaffOutstanding[] | null>(null);
  const [charges, setCharges] = useState<StaffChargeDetail[]>([]);
  const [expandedStaff, setExpandedStaff] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [{ data: summary, error: summaryError }, { data: details, error: detailsError }] = await Promise.all([
        supabase.rpc("staff_tab_summary"),
        supabase.rpc("staff_tab_unpaid_details"),
      ]);
      if (cancelled) return;
      if (summaryError || detailsError) {
        setError((summaryError ?? detailsError)?.message ?? "Unable to load staff credit");
        setRows([]);
        setCharges([]);
        return;
      }
      setRows(((summary ?? []) as StaffOutstanding[]).filter((row) => Number(row.outstanding) > 0)
        .sort((a, b) => Number(b.outstanding) - Number(a.outstanding)));
      setCharges(((details ?? []) as StaffChargeDetail[]).map((charge) => ({
        ...charge,
        subtotal: Number(charge.subtotal),
        discount_amount: Number(charge.discount_amount),
        amount: Number(charge.amount),
      })));
    })();
    return () => { cancelled = true; };
  }, []);

  const collected = r.staffTabCashCollected + r.staffTabQrCollected;
  const totalOutstanding = (rows ?? []).reduce((s, row) => s + Number(row.outstanding || 0), 0);

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{th ? "เครดิตพนักงาน / ลูกหนี้พนักงาน" : "Staff credit / employee receivables"}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="space-y-1">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{th ? "รายการในช่วงที่เลือก" : "Selected-period activity"}</div>
          <Row label={th ? "ยอดขายเครดิตพนักงาน" : "Staff credit sales"} value={thb(r.staffTabCharged)} />
          <Row label={th ? "รับชำระเงินสด" : "Collected — cash"} value={thb(r.staffTabCashCollected)} />
          <Row label={th ? "รับชำระ QR" : "Collected — QR"} value={thb(r.staffTabQrCollected)} />
          <Row label={th ? "รับชำระรวม" : "Total collected"} value={thb(collected)} bold />
          <Row label={th ? "ลูกหนี้เปลี่ยนแปลงสุทธิ" : "Net receivable change"} value={thb(r.staffTabCharged - collected)} bold />
        </div>
        <div className="space-y-1 border-t pt-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{th ? "ยอดค้างชำระปัจจุบัน (ณ ตอนนี้)" : "Current outstanding (snapshot now)"}</div>
          <p className="text-xs text-muted-foreground">{th ? "ยอดปัจจุบัน ไม่ใช่ยอดของช่วงที่เลือก" : "Live balance as of now — not a total for the selected period."}</p>
          {rows === null && <p className="text-muted-foreground">{th ? "กำลังโหลด…" : "Loading…"}</p>}
          {error && <p className="text-destructive text-xs">{error}</p>}
          {rows && !error && rows.length === 0 && <p className="text-muted-foreground">{th ? "ไม่มียอดค้างชำระของพนักงาน" : "No outstanding staff credit"}</p>}
          {rows && rows.length > 0 && (
            <>
              <StaffOutstandingRows rows={rows} charges={charges} expandedStaff={expandedStaff} onToggle={(staffId) => setExpandedStaff((current) => {
                const next = new Set(current);
                if (next.has(staffId)) next.delete(staffId); else next.add(staffId);
                return next;
              })} />
              <div className="border-t pt-2"><Row label={th ? "ยอดค้างชำระรวม" : "Total outstanding"} value={thb(totalOutstanding)} bold /></div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function DailySalesHistory({
  buildReport,
  restaurantName,
  range,
  custom,
}: {
  buildReport: (shift: Shift) => Promise<ReportData>;
  restaurantName: string;
  range: HistRange;
  custom?: DateRange;
}) {
  const { lang } = useI18n();
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [selected, setSelected] = useState<Shift | null>(null);
  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);

  const openShiftReport = async (shift: Shift) => {
    setSelected(shift);
    setLoading(true);
    try {
      setReport(await buildReport(shift));
    } catch (error) {
      toast.error(localizeError(error, lang, "load"));
      setReport(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const bounds = historyBoundsFor(range, custom);
      if (!bounds) return;
      const ids = await shiftIdsFor(range, bounds);
      const { data, error } = ids.length
        ? await supabase.from("shifts").select("*").in("id", ids).order("opened_at", { ascending: false })
        : { data: [] as Shift[], error: null };
      if (cancelled) return;
      if (error) {
        toast.error(localizeError(error, lang, "load"));
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as Shift[];
      setShifts(rows);
      if (rows[0]) await openShiftReport(rows[0]);
      else {
        setSelected(null);
        setReport(null);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // Reload when the shared history range changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, custom]);

  const printSelected = async () => {
    if (!selected || !report || printing) return;
    setPrinting(true);
    try {
      await printSalesHistoryReport(report, selected, restaurantName);
      toast.success("Sales report printed");
    } catch (error) {
      toast.error(localizeError(error, lang, "print"));
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Sales History</CardTitle>
          <p className="text-xs text-muted-foreground">Each row is one register OPEN → Z CLOSE shift.</p>
        </CardHeader>
        <CardContent className="max-h-[68vh] space-y-2 overflow-y-auto">
          {shifts.length === 0 && !loading && <p className="py-8 text-center text-sm text-muted-foreground">No register shifts found.</p>}
          {shifts.map((shift) => (
            <button
              key={shift.id}
              type="button"
              onClick={() => void openShiftReport(shift)}
              className={`w-full rounded-lg border p-3 text-left transition-colors ${selected?.id === shift.id ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{bangkokDateKey(new Date(shift.opened_at))}</span>
                <Badge variant={shift.status === "open" ? "default" : "secondary"}>{shift.status === "open" ? "OPEN" : "Z CLOSED"}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Open {formatBangkokDateTime(shift.opened_at)}</p>
              <p className="text-xs text-muted-foreground">Close {formatBangkokDateTime(shift.closed_at)}</p>
            </button>
          ))}
        </CardContent>
      </Card>

      <div className="space-y-4">
        {selected && (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div>
                <p className="font-bold">Business day {bangkokDateKey(new Date(selected.opened_at))}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBangkokDateTime(selected.opened_at)} → {formatBangkokDateTime(selected.closed_at)}
                </p>
              </div>
              <Button onClick={() => void printSelected()} disabled={!report || printing}>
                <Printer className="mr-2 h-4 w-4" />{printing ? "Printing…" : "Print Sales Report"}
              </Button>
            </CardContent>
          </Card>
        )}
        {loading && <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">Loading sales report…</CardContent></Card>}
        {!loading && report && (
          <>
            <ReportCard r={report} />
            <SalesTipsCard r={report} />
            {report.qrByBucket.length > 0 && (
              <Card>
                <CardHeader><CardTitle className="text-base">KBank QR cutoff</CardTitle></CardHeader>
                <CardContent className="space-y-1 text-sm">
                  {report.qrByBucket.map((bucket) => <Row key={bucket.label} label={bucket.label} value={thb(bucket.net)} />)}
                  <div className="border-t pt-2"><Row label="QR total" value={thb(report.byMethod.qr)} bold /></div>
                </CardContent>
              </Card>
            )}
            <StaffCreditCard r={report} />
          </>
        )}
      </div>
    </div>
  );
}

function ZReportHistoryTab({ restaurantName }: { restaurantName: string }) {
  const { lang } = useI18n();
  const [range, setRange] = useState<HistRange>("month");
  const [custom, setCustom] = useState<DateRange | undefined>();
  const [rows, setRows] = useState<ClosedShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [printingId, setPrintingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const bounds = historyBoundsFor(range, custom);
      if (!bounds) return;
      const ids = await shiftIdsFor(range, bounds);
      const { data, error } = ids.length
        ? await supabase.from("shifts")
          .select("id,business_day,opened_at,closed_at,opening_float,status,cash_count,totals,opened_operator_name,closed_operator_name")
          .eq("status", "closed").in("id", ids).order("business_day", { ascending: false })
        : { data: [] as ClosedShift[], error: null };
      if (error) throw error;
      const closedShifts = (data ?? []) as unknown as ClosedShift[];
      const shiftIds = closedShifts.map((shift) => shift.id);
      const { data: activity, error: settlementError } = shiftIds.length
        ? await (supabase as any)
            .rpc("staff_tab_shift_activity", { p_shift_ids: shiftIds })
        : { data: [], error: null };
      if (settlementError) throw settlementError;
      const settlementsByShift = new Map<string, StaffTabCollection[]>();
      for (const row of (activity ?? []).filter((item: any) => item.activity_type === "settlement")) {
        const details = settlementsByShift.get(row.shift_id) ?? [];
        details.push({
          staffName: row.staff_name ?? "—",
          method: row.method === "qr" ? "qr" : "cash",
          amount: Number(row.amount),
        });
        settlementsByShift.set(row.shift_id, details);
      }
      setRows(closedShifts.map((shift) => {
        const details = settlementsByShift.get(shift.id) ?? [];
        if (!shift.totals || details.length === 0) return shift;
        return {
          ...shift,
          totals: {
            ...shift.totals,
            staffTabCollections: details,
            staffTabCashCollected: details.filter((item) => item.method === "cash")
              .reduce((sum, item) => sum + item.amount, 0),
            staffTabQrCollected: details.filter((item) => item.method === "qr")
              .reduce((sum, item) => sum + item.amount, 0),
          },
        };
      }));
    } catch (error) {
      toast.error(localizeError(error, lang, "load"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [range, custom]);

  const reprint = async (shift: ClosedShift) => {
    if (!shift.totals) { toast.error(lang === "th" ? "กะนี้ไม่มีข้อมูล Z Report ที่บันทึกไว้" : "This shift does not have a saved Z report snapshot"); return; }
    setPrintingId(shift.id);
    try {
      const report = historicalReport(shift.totals);
      // Some older close snapshots omitted loyalty-point redemptions from the
      // Member discount line. Rebuild this one classification from the
      // authoritative closed bills before printing; no sales data is changed.
      const { data: memberBills, error: memberBillsError } = await supabase
        .from("bills")
        .select("member_discount_amount,loyalty_discount_amount")
        .eq("shift_id", shift.id)
        .in("status", ["paid", "partial_refund", "refunded"])
        .not("is_test", "is", true);
      if (memberBillsError) throw memberBillsError;
      report.member = totalMemberDiscount(memberBills ?? []);
      // Older closing snapshots only stored collection totals. Rehydrate the
      // employee and tender detail so a historical reprint remains auditable.
      const { data: activity, error: settlementError } = await (supabase as any)
        .rpc("staff_tab_shift_activity", { p_shift_ids: [shift.id] });
      if (settlementError) throw settlementError;
      const collectionDetails: StaffTabCollection[] = (activity ?? [])
        .filter((row: any) => row.activity_type === "settlement")
        .map((row: any) => ({
        staffName: row.staff_name ?? "—",
        method: row.method === "qr" ? "qr" : "cash",
        amount: Number(row.amount),
      }));
      if (collectionDetails.length > 0) {
        report.staffTabCollections = collectionDetails;
        report.staffTabCashCollected = collectionDetails
          .filter((item) => item.method === "cash")
          .reduce((sum, item) => sum + item.amount, 0);
        report.staffTabQrCollected = collectionDetails
          .filter((item) => item.method === "qr")
          .reduce((sum, item) => sum + item.amount, 0);
      }
      const counts = Object.fromEntries(
        Object.entries(shift.cash_count ?? {}).map(([denom, count]) => [Number(denom), Number(count)]),
      ) as Record<number, number>;
      // Reprint is its own explicit job key and never touches shift data.
      await openPrintWindow("Z", report, shift, counts, restaurantName, canPrintDirect()
        ? async (p) => { await enqueueDurablePrint({ jobKey: `z-reprint:${shift.id}:${crypto.randomUUID()}`, printer: "counter", payload: p, sourceType: "z_reprint", sourceId: shift.id }); }
        : undefined, shift.closed_operator_name);
      toast.success(`Z report ${shift.business_day} sent to printer`);
    } catch (error) {
      toast.error(localizeError(error, lang, "print"));
    } finally {
      setPrintingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <ShiftCloseReview />
      <HistoryRangeBar range={range} onRange={setRange} custom={custom} onCustom={setCustom} />
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3">
        <div>
          <CardTitle>Z Report History</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">Saved closing snapshots. Reprinting does not change sales or reopen a shift.</p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>Refresh</Button>
      </CardHeader>
      <CardContent>
        {loading ? <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p> : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No closed Z reports found.</p>
        ) : (
          <div className="space-y-2">
            {rows.map((shift) => {
              const totals = shift.totals ? historicalReport(shift.totals) : null;
              const saved = shift.totals as Record<string, unknown> | null;
              const counts = Object.fromEntries(
                Object.entries(shift.cash_count ?? {}).map(([denom, count]) => [Number(denom), Number(count)]),
              ) as Record<number, number>;
              const cashSummary = totals ? calcCashSummary(counts, totals) : null;
              return (
                <div key={shift.id} className="flex items-center justify-between gap-4 rounded-lg border p-3">
                  <div className="min-w-0">
                    <p className="font-semibold">Business day {shift.business_day}</p>
                    <p className="text-xs text-muted-foreground">
                      Closed {shift.closed_at ? new Date(shift.closed_at).toLocaleString(undefined, { timeZone: "Asia/Bangkok" }) : "—"}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-sm tabular-nums">
                      <span>Net sales <b>{thb(totals?.net ?? 0)}</b></span>
                      <span>Expected {thb(cashSummary?.expected ?? Number(saved?.expected ?? 0))}</span>
                      <span>Counted {thb(cashSummary?.cashTotal ?? Number(saved?.cashTotal ?? 0))}</span>
                      <span>Over / Short {thb(cashSummary?.overShort ?? Number(saved?.overShort ?? 0))}</span>
                    </div>
                  </div>
                  <Button onClick={() => reprint(shift)} disabled={!shift.totals || printingId === shift.id}>
                    <Printer className="mr-2 h-4 w-4" />{printingId === shift.id ? "Printing…" : "Reprint Z"}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
    </div>
  );
}

type LoyaltyAuditRow = {
  id: string;
  member_id: string;
  bill_id: string | null;
  refund_id: string | null;
  type: string;
  points: number;
  balance_after: number;
  description: string | null;
  expires_at: string | null;
  approved_by: string | null;
  created_at: string;
  member_name: string;
  member_phone: string | null;
  approver_name: string | null;
};

const POINT_TYPES = [
  "opening", "signup_bonus", "earn", "redeem", "adjust", "expire",
  "refund_earn_reversal", "refund_redeem_restore", "merge",
];

function csvCell(value: unknown) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function LoyaltyAuditTab() {
  const { t, lang } = useI18n();
  const [range, setRange] = useState<HistRange>("month");
  const [custom, setCustom] = useState<DateRange | undefined>();
  const [type, setType] = useState("all");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<LoyaltyAuditRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      let request = (supabase as any)
        .from("member_point_ledger")
        .select("id,member_id,bill_id,refund_id,type,points,balance_after,description,expires_at,approved_by,created_at")
        .order("created_at", { ascending: false })
        .limit(1000);
      const bounds = historyBoundsFor(range, custom);
      if (!bounds) return;
      request = request.gte("created_at", bounds[0].toISOString()).lte("created_at", bounds[1].toISOString());
      if (type !== "all") request = request.eq("type", type);

      const { data, error } = await request;
      if (error) throw error;
      const ledger = (data ?? []) as Omit<LoyaltyAuditRow, "member_name" | "member_phone" | "approver_name">[];
      const memberIds = [...new Set(ledger.map((row) => row.member_id))];
      const approverIds = [...new Set(ledger.map((row) => row.approved_by).filter(Boolean))] as string[];
      const [{ data: members }, { data: approvers }] = await Promise.all([
        memberIds.length
          ? supabase.from("members").select("id,full_name,phone").in("id", memberIds)
          : Promise.resolve({ data: [] as { id: string; full_name: string; phone: string | null }[], error: null }),
        approverIds.length
          ? supabase.from("staff").select("id,name").in("id", approverIds)
          : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
      ]);
      const memberMap = new Map((members ?? []).map((member) => [member.id, member]));
      const approverMap = new Map((approvers ?? []).map((person) => [person.id, person.name]));
      setRows(ledger.map((row) => {
        const member = memberMap.get(row.member_id);
        return {
          ...row,
          member_name: member?.full_name ?? "Unknown member",
          member_phone: member?.phone ?? null,
          approver_name: row.approved_by ? (approverMap.get(row.approved_by) ?? "Unknown") : null,
        };
      }));
    } catch (error) {
      toast.error(localizeError(error, lang, "load"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [range, custom, type]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return rows;
    return rows.filter((row) =>
      `${row.member_name} ${row.member_phone ?? ""} ${row.description ?? ""}`.toLocaleLowerCase().includes(needle));
  }, [query, rows]);

  const totals = useMemo(() => filtered.reduce((sum, row) => {
    if (row.points > 0) sum.added += row.points;
    if (row.points < 0) sum.deducted += Math.abs(row.points);
    sum.net += row.points;
    return sum;
  }, { added: 0, deducted: 0, net: 0 }), [filtered]);

  const exportCsv = () => {
    const header = ["Date", "Member", "Phone", "Type", "Points", "Balance after", "Reason", "Approved by", "Bill ID", "Refund ID", "Expires"];
    const body = filtered.map((row) => [
      new Date(row.created_at).toLocaleString(undefined, { timeZone: "Asia/Bangkok" }), row.member_name, row.member_phone, row.type,
      row.points, row.balance_after, row.description, row.approver_name, row.bill_id, row.refund_id, row.expires_at,
    ]);
    const csv = [header, ...body].map((line) => line.map(csvCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `loyalty-audit-${bkkFileStamp()}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <HistoryRangeBar range={range} onRange={setRange} custom={custom} onCustom={setCustom} />
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("rep_all_point_types")}</SelectItem>
            {POINT_TYPES.map((value) => <SelectItem key={value} value={value}>{value.replaceAll("_", " ")}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="min-w-56 flex-1">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("rep_search_member")} />
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!filtered.length}>
          <Download className="mr-2 h-4 w-4" />{t("rep_export_csv")}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="py-4"><p className="text-sm text-muted-foreground">{t("rep_points_added")}</p><p className="text-2xl font-bold text-green-700">+{totals.added.toLocaleString()}</p></CardContent></Card>
        <Card><CardContent className="py-4"><p className="text-sm text-muted-foreground">{t("rep_points_deducted")}</p><p className="text-2xl font-bold text-red-600">-{totals.deducted.toLocaleString()}</p></CardContent></Card>
        <Card><CardContent className="py-4"><p className="text-sm text-muted-foreground">{t("rep_points_net")}</p><p className="text-2xl font-bold">{totals.net > 0 ? "+" : ""}{totals.net.toLocaleString()}</p></CardContent></Card>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="max-h-[58vh] overflow-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b text-left">
                <th className="px-3 py-2 font-medium">{t("rep_date")}</th>
                <th className="px-3 py-2 font-medium">{t("nav_members")}</th>
                <th className="px-3 py-2 font-medium">{t("rep_transaction_type")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col_points")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("rep_balance")}</th>
                <th className="px-3 py-2 font-medium">{t("mem_adjust_reason")}</th>
                <th className="px-3 py-2 font-medium">{t("rep_approved_by")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id} className="border-b last:border-0 align-top">
                  <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{new Date(row.created_at).toLocaleString(undefined, { timeZone: "Asia/Bangkok" })}</td>
                  <td className="px-3 py-3"><p className="font-medium">{row.member_name}</p><p className="text-xs text-muted-foreground">{row.member_phone || "—"}</p></td>
                  <td className="px-3 py-3"><Badge variant="secondary">{row.type.replaceAll("_", " ")}</Badge></td>
                  <td className={`px-3 py-3 text-right font-bold tabular-nums ${row.points >= 0 ? "text-green-700" : "text-red-600"}`}>{row.points > 0 ? "+" : ""}{row.points.toLocaleString()}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{row.balance_after.toLocaleString()}</td>
                  <td className="max-w-xs px-3 py-3 text-muted-foreground">{row.description || "—"}</td>
                  <td className="px-3 py-3">{row.approver_name || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !filtered.length && <div className="p-10 text-center text-muted-foreground">{t("rep_no_point_activity")}</div>}
          {loading && <div className="p-10 text-center text-muted-foreground">{t("loading")}</div>}
        </div>
      </div>
      {rows.length >= 1000 && <p className="text-xs text-muted-foreground">{t("rep_latest_1000")}</p>}
    </div>
  );
}

type HistRange = HistoryRange;

function histBounds(r: Exclude<HistRange, "custom">): [Date, Date] {
  return bkkPresetBounds(r); // Bangkok calendar bounds, device-timezone independent
}

function historyBoundsFor(range: HistRange, custom?: DateRange): [Date, Date] | null {
  if (range !== "custom") return histBounds(range);
  if (!custom?.from || !custom.to) return null;
  return pickerBounds(custom.from, custom.to);
}

function BillHistoryTab() {
  const [range, setRange] = useState<HistRange>("today");
  const [custom, setCustom] = useState<DateRange | undefined>();
  const [bills, setBills] = useState<BillRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [receiptSearch, setReceiptSearch] = useState("");

  const getBounds = (): [Date, Date] | null => {
    if (range === "custom") {
      if (!custom?.from) return null;
      const s = pickerBounds(custom.from, custom.to)[0];
      const e = pickerBounds(custom.from, custom.to)[1];
      return [s, e];
    }
    return histBounds(range);
  };

  const load = async (searchOverride?: string) => {
    const bounds = getBounds();
    if (!bounds) return;
    setLoading(true);
    try {
      const search = (searchOverride ?? receiptSearch).trim().toUpperCase();
      const shiftIds = search ? [] : await shiftIdsFor(range, bounds);
      if (!search && !shiftIds.length) { setBills([]); setLoaded(true); return; }

      let billsQuery = supabase
        .from("bills")
        .select("id,total,paid_at,order_id,receipt_number")
        .not("is_test", "is", true)
        .in("status", ["paid", "partial_refund", "refunded"])
        .order("paid_at", { ascending: false })
        .limit(500);
      billsQuery = search
        ? billsQuery.ilike("receipt_number", `%${search}%`)
        : billsQuery.in("shift_id", shiftIds);
      const { data: rawBills } = await billsQuery;

      if (!rawBills?.length) { setBills([]); setLoaded(true); return; }

      const billIds = rawBills.map((b) => b.id);
      const orderIds = rawBills.map((b) => b.order_id).filter(Boolean) as string[];

      const [{ data: orders }, { data: pays }] = await Promise.all([
        supabase.from("orders").select("id,table_id").in("id", orderIds),
        supabase.from("payments").select("bill_id,method,amount,tip_amount").in("bill_id", billIds),
      ]);

      const tableIds = [...new Set((orders ?? []).map((o) => o.table_id).filter(Boolean))] as string[];
      const { data: tables } = tableIds.length
        ? await supabase.from("restaurant_tables").select("id,code").in("id", tableIds)
        : { data: [] as { id: string; code: string }[] };

      const tableMap = new Map((tables ?? []).map((t) => [t.id, t.code]));
      const orderMap = new Map((orders ?? []).map((o) => [o.id, o.table_id as string]));

      const result: BillRow[] = rawBills.map((b) => {
        const tableId = orderMap.get(b.order_id ?? "");
        return {
          id: b.id,
          receipt_number: b.receipt_number,
          paid_at: b.paid_at ?? "",
          total: Number(b.total),
          table_code: tableId ? (tableMap.get(tableId) ?? "—") : "—",
          payments: (pays ?? [])
            .filter((p) => p.bill_id === b.id)
            .map((p) => ({
              method: p.method,
              amount: Number(p.amount),
              tip_amount: Number(p.tip_amount ?? 0),
            })),
        };
      });

      setBills(result);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [range]);
  useEffect(() => { if (range === "custom" && custom?.from && custom?.to) load(); /* eslint-disable-next-line */ }, [custom]);

  const methodChip = (method: string, amount: number, tipAmount: number) => {
    const received = amount + tipAmount;
    const cls =
      method === "cash" ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400" :
      method === "qr"   ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-400" :
      method === "gov_qr" ? "bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-400" :
                          "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-400";
    const label = method === "qr" ? "QR" : method === "gov_qr" ? "Gov QR" : method === "card" ? "Card" : "Cash";
    return (
      <span key={method + amount} className={`text-xs px-2 py-0.5 rounded-full font-medium ${cls}`}>
        {label} {thb(received)}
        {tipAmount > 0 && (
          <span className="ml-1 font-normal opacity-80">
            (Bill {thb(amount)} + Tip {thb(tipAmount)})
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <HistoryRangeBar range={range} onRange={setRange} custom={custom} onCustom={setCustom}
        trailing={loaded ? <span className="ml-1 text-xs text-muted-foreground">{bills.length} bill{bills.length !== 1 ? "s" : ""}</span> : null} />

      <div className="flex max-w-xl gap-2">
        <Input value={receiptSearch} onChange={(event) => setReceiptSearch(event.target.value)}
          placeholder="Receipt number (for example LM20261006001)"
          onKeyDown={(event) => { if (event.key === "Enter") void load(); }} />
        <Button variant="outline" onClick={() => void load()}>
          <Search className="h-4 w-4 mr-2" />Search
        </Button>
        {receiptSearch && <Button variant="ghost" onClick={() => { setReceiptSearch(""); void load(""); }}>Clear</Button>}
      </div>

      {loaded && (
        bills.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground text-sm">
              No paid bills found for this period
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-1.5">
            {bills.map((b) => (
              <Card key={b.id} className="hover:bg-muted/30 transition-colors">
                <CardContent className="py-3 flex items-center gap-3">
                  <div className="text-xs text-muted-foreground shrink-0 w-24 tabular-nums">
                    <div>{new Date(b.paid_at).toLocaleDateString(undefined, { timeZone: "Asia/Bangkok" })}</div>
                    <div>{new Date(b.paid_at).toLocaleTimeString([], { timeZone: "Asia/Bangkok",  hour: "2-digit", minute: "2-digit" })}</div>
                  </div>
                  <span className="font-semibold text-sm shrink-0 w-10">{b.table_code}</span>
                  <span className="font-mono text-xs shrink-0 w-28">{b.receipt_number ?? "—"}</span>
                  <span className="font-bold tabular-nums shrink-0 w-24 text-right">{thb(b.total)}</span>
                  <div className="flex gap-1 flex-wrap flex-1 min-w-0">
                    {b.payments.map((p, i) => (
                      <span key={i}>{methodChip(p.method, p.amount, p.tip_amount)}</span>
                    ))}
                  </div>
                  <Link to="/bill/$billId" params={{ billId: b.id }} className="shrink-0">
                    <Button size="sm" variant="outline">
                      View <ArrowRight className="h-3 w-3 ml-1" />
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Item Sales Tab
// ---------------------------------------------------------------------------
type ItemSalesRow = {
  menu_id: string;
  name_th: string;
  name_en: string;
  category_th: string;
  category_en: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  revenue: number;
};

function ItemSalesTab() {
  const { t, lang } = useI18n();
  const [range, setRange] = useState<HistRange>("today");
  const [custom, setCustom] = useState<DateRange | undefined>();
  const [rows, setRows] = useState<ItemSalesRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [catFilter, setCatFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  const getBounds = (): [Date, Date] | null => {
    if (range === "custom") {
      if (!custom?.from) return null;
      const s = pickerBounds(custom.from, custom.to)[0];
      const e = pickerBounds(custom.from, custom.to)[1];
      return [s, e];
    }
    return histBounds(range);
  };

  const load = async () => {
    const bounds = getBounds();
    if (!bounds) return;
    setLoading(true);
    try {
      const shiftIds = await shiftIdsFor(range, bounds);
      if (!shiftIds.length) { setRows([]); setLoaded(true); return; }

      // 1. Paid bills in range → order IDs
      const { data: bills } = await supabase
        .from("bills")
        .select("id,order_id")
        .not("is_test", "is", true)
        .in("status", ["paid", "partial_refund", "refunded"])
        .in("shift_id", shiftIds)
        .limit(2000);

      if (!bills?.length) { setRows([]); setLoaded(true); return; }

      const orderIds = bills.map((b) => b.order_id).filter(Boolean) as string[];

      // 2. Non-voided order items for those orders
      const { data: items } = await (supabase as any)
        .from("order_items")
        .select("menu_id,name_th,name_en,qty,unit_price,unit_cost")
        .in("order_id", orderIds)
        .neq("status", "voided");

      if (!items?.length) { setRows([]); setLoaded(true); return; }

      // 3. Menus → category IDs
      const menuIds = [...new Set((items as any[]).map((i) => i.menu_id).filter(Boolean))] as string[];
      const { data: menus } = menuIds.length
        ? await supabase.from("menus").select("id,category_id").in("id", menuIds)
        : { data: [] as { id: string; category_id: string | null }[] };

      // 4. Categories
      const catIds = [...new Set((menus ?? []).map((m) => m.category_id).filter(Boolean))] as string[];
      const { data: cats } = catIds.length
        ? await supabase.from("categories").select("id,name_th,name_en").in("id", catIds)
        : { data: [] as { id: string; name_th: string; name_en: string }[] };

      const menuCatMap = new Map((menus ?? []).map((m) => [m.id, m.category_id]));
      const catMap = new Map((cats ?? []).map((c) => [c.id, { th: c.name_th, en: c.name_en }]));

      // 5. Aggregate by menu_id (fall back to name_th when menu_id is null)
      const agg = new Map<string, ItemSalesRow>();
      for (const item of items) {
        const key = item.menu_id ?? `__name__${item.name_th}`;
        if (!agg.has(key)) {
          const catId = item.menu_id ? (menuCatMap.get(item.menu_id) ?? null) : null;
          const cat = catId ? catMap.get(catId) : null;
          agg.set(key, {
            menu_id: item.menu_id ?? "",
            name_th: item.name_th,
            name_en: item.name_en,
            category_th: cat?.th ?? "—",
            category_en: cat?.en ?? "—",
            qty: 0,
            unit_price: Number(item.unit_price),
            unit_cost: Number((item as any).unit_cost ?? 0),
            revenue: 0,
          });
        }
        const row = agg.get(key)!;
        row.qty += item.qty;
        row.revenue += item.qty * Number(item.unit_price);
      }

      // Sort by quantity sold, descending
      setRows([...agg.values()].sort((a, b) => b.qty - a.qty));
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [range]);
  useEffect(() => { if (range === "custom" && custom?.from && custom?.to) load(); /* eslint-disable-next-line */ }, [custom]);

  // Unique categories derived from loaded data
  const categories = useMemo(() => {
    const seen = new Set<string>();
    const result: { key: string; th: string; en: string }[] = [];
    for (const r of rows) {
      if (r.category_th !== "—" && !seen.has(r.category_th)) {
        seen.add(r.category_th);
        result.push({ key: r.category_th, th: r.category_th, en: r.category_en });
      }
    }
    return result;
  }, [rows]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (catFilter !== "all" && r.category_th !== catFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (!r.name_th.toLowerCase().includes(q) && !r.name_en.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [rows, catFilter, search]);

  const totalQty = filtered.reduce((s, r) => s + r.qty, 0);
  const totalRevenue = filtered.reduce((s, r) => s + r.revenue, 0);
  const totalCost = filtered.reduce((s, r) => s + r.unit_cost * r.qty, 0);
  const totalProfit = totalRevenue - totalCost;

  const handlePrint = () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${t("item_sales")}</title>
<style>
  body{font-family:ui-sans-serif,system-ui;padding:24px;max-width:900px;margin:auto}
  h1{text-align:center;margin:0 0 4px;font-size:20px}
  .meta{text-align:center;font-size:12px;color:#555;margin-bottom:12px}
  .summary{display:flex;gap:32px;margin-bottom:12px;font-size:14px}
  .summary span b{font-size:18px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{padding:5px 8px;border:1px solid #ddd;text-align:left}
  th{background:#f5f5f5;font-weight:600}
  .num{text-align:right;font-variant-numeric:tabular-nums}
  .rank{color:#888;font-size:11px}
  tfoot td{font-weight:700;background:#f9f9f9}
</style></head><body>
<h1>${t("item_sales")}</h1>
<div class="meta">${new Date().toLocaleString(undefined, { timeZone: "Asia/Bangkok" })}</div>
<div class="summary">
  <span>${t("total_items_sold")}: <b>${totalQty.toLocaleString()}</b></span>
  <span>${t("total_revenue")}: <b>${thb(totalRevenue)}</b></span>
</div>
<table>
<thead><tr>
  <th class="rank">#</th>
  <th>${t("item_name_th")}</th>
  <th>${t("item_name_en")}</th>
  <th>${t("category")}</th>
  <th class="num">${t("qty_sold")}</th>
  <th class="num">${t("unit_price")}</th>
  <th class="num">${t("revenue")}</th>
  <th class="num">Unit Cost</th>
  <th class="num">Total Cost</th>
  <th class="num">Profit</th>
  <th class="num">Margin %</th>
</tr></thead>
<tbody>
${filtered.map((r, i) => {
  const tc = r.unit_cost * r.qty;
  const profit = r.revenue - tc;
  const margin = r.revenue > 0 ? (profit / r.revenue * 100).toFixed(1) : "—";
  return `<tr>
  <td class="rank">${i + 1}</td>
  <td>${escapeHtml(r.name_th)}</td>
  <td>${escapeHtml(r.name_en)}</td>
  <td>${escapeHtml(lang === "th" ? r.category_th : r.category_en)}</td>
  <td class="num">${r.qty}</td>
  <td class="num">${thb(r.unit_price)}</td>
  <td class="num">${thb(r.revenue)}</td>
  <td class="num">${thb(r.unit_cost)}</td>
  <td class="num">${thb(tc)}</td>
  <td class="num">${thb(profit)}</td>
  <td class="num">${margin}${r.revenue > 0 ? "%" : ""}</td>
</tr>`;
}).join("")}
</tbody>
<tfoot><tr>
  <td colspan="4">${t("total")}</td>
  <td class="num">${totalQty}</td>
  <td></td>
  <td class="num">${thb(totalRevenue)}</td>
  <td></td>
  <td class="num">${thb(totalCost)}</td>
  <td class="num">${thb(totalProfit)}</td>
  <td class="num">${totalRevenue > 0 ? (totalProfit / totalRevenue * 100).toFixed(1) + "%" : "—"}</td>
</tr></tfoot>
</table>
<script>window.onload=()=>setTimeout(()=>window.print(),100)</script>
</body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  };

  return (
    <div className="space-y-4">
      {/* ── Date filter ── */}
      <HistoryRangeBar range={range} onRange={setRange} custom={custom} onCustom={setCustom} />

      {/* ── Summary cards ── */}
      {loaded && (
        <div className="grid grid-cols-2 gap-4">
          <Card>
            <CardContent className="pt-5">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{t("total_items_sold")}</p>
              <p className="text-3xl font-bold mt-1 tabular-nums">{totalQty.toLocaleString()}</p>
              {catFilter !== "all" || search ? (
                <p className="text-xs text-muted-foreground mt-0.5">{t("total")}: {rows.reduce((s, r) => s + r.qty, 0).toLocaleString()}</p>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{t("total_revenue")}</p>
              <p className="text-3xl font-bold mt-1 tabular-nums">{thb(totalRevenue)}</p>
              {catFilter !== "all" || search ? (
                <p className="text-xs text-muted-foreground mt-0.5">{t("total")}: {thb(rows.reduce((s, r) => s + r.revenue, 0))}</p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── Filter + search + print bar ── */}
      {loaded && rows.length > 0 && (
        <div className="flex gap-2 flex-wrap items-center">
          <Input
            placeholder={t("search_items")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-44 h-8 text-sm"
          />
          <Select value={catFilter} onValueChange={setCatFilter}>
            <SelectTrigger className="w-44 h-8 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("all_categories")}</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.key} value={c.key}>
                  {lang === "th" ? c.th : c.en}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">
            {filtered.length} {lang === "th" ? "เมนู" : "items"}
          </span>
          <Button size="sm" variant="outline" className="ml-auto" onClick={handlePrint}>
            <Printer className="h-3.5 w-3.5 mr-1.5" />{t("print")}
          </Button>
        </div>
      )}

      {/* ── Table ── */}
      {loading && <p className="text-sm text-muted-foreground py-8 text-center">{t("loading")}</p>}
      {loaded && !loading && (
        filtered.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground text-sm">
              {t("no_sales_period")}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40">
                      <th className="text-left px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground w-8">#</th>
                      <th className="text-left px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground">{t("item_name_th")}</th>
                      <th className="text-left px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden sm:table-cell">{t("item_name_en")}</th>
                      <th className="text-left px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden md:table-cell">{t("category")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground">{t("qty_sold")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden sm:table-cell">{t("unit_price")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground">{t("revenue")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden lg:table-cell">{t("rep_unit_cost")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden lg:table-cell">{t("rep_total_cost")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden lg:table-cell">{t("rep_profit")}</th>
                      <th className="text-right px-3 py-3 text-xs uppercase tracking-wide text-muted-foreground hidden lg:table-cell">Margin %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r, i) => {
                      const medal = i === 0 ? "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                                 : i === 1 ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                 : i === 2 ? "bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300"
                                 : "bg-muted/60 text-muted-foreground";
                      const rowTotalCost = r.unit_cost * r.qty;
                      const rowProfit = r.revenue - rowTotalCost;
                      const rowMargin = r.revenue > 0 ? (rowProfit / r.revenue * 100).toFixed(1) : null;
                      return (
                        <tr key={r.menu_id || i} className="border-b last:border-0 hover:bg-muted/20 transition-colors">
                          <td className="px-3 py-3 text-xs text-muted-foreground">{i + 1}</td>
                          <td className="px-3 py-3 font-medium leading-tight">{r.name_th}</td>
                          <td className="px-3 py-3 text-xs text-muted-foreground hidden sm:table-cell">{r.name_en}</td>
                          <td className="px-3 py-3 hidden md:table-cell">
                            <span className="px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground">
                              {lang === "th" ? r.category_th : r.category_en}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <span className={`inline-flex items-center justify-center min-w-[2rem] px-2 py-0.5 rounded-full text-xs font-bold tabular-nums ${medal}`}>
                              {r.qty}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right text-xs text-muted-foreground tabular-nums hidden sm:table-cell">{thb(r.unit_price)}</td>
                          <td className="px-3 py-3 text-right font-semibold tabular-nums">{thb(r.revenue)}</td>
                          <td className="px-3 py-3 text-right text-xs text-muted-foreground tabular-nums hidden lg:table-cell">{thb(r.unit_cost)}</td>
                          <td className="px-3 py-3 text-right text-xs tabular-nums hidden lg:table-cell">{thb(rowTotalCost)}</td>
                          <td className={`px-3 py-3 text-right text-xs tabular-nums hidden lg:table-cell ${rowProfit >= 0 ? "text-green-600 dark:text-green-400" : "text-red-500"}`}>{thb(rowProfit)}</td>
                          <td className="px-3 py-3 text-right text-xs tabular-nums hidden lg:table-cell text-muted-foreground">{rowMargin !== null ? `${rowMargin}%` : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {filtered.length > 1 && (
                    <tfoot>
                      <tr className="border-t bg-muted/30 font-bold text-sm">
                        <td colSpan={4} className="px-3 py-3">{t("total")}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{totalQty.toLocaleString()}</td>
                        <td className="hidden sm:table-cell" />
                        <td className="px-3 py-3 text-right tabular-nums">{thb(totalRevenue)}</td>
                        <td className="hidden lg:table-cell" />
                        <td className="px-3 py-3 text-right tabular-nums hidden lg:table-cell">{thb(totalCost)}</td>
                        <td className={`px-3 py-3 text-right tabular-nums hidden lg:table-cell ${totalProfit >= 0 ? "text-green-600 dark:text-green-400" : "text-red-500"}`}>{thb(totalProfit)}</td>
                        <td className="px-3 py-3 text-right tabular-nums hidden lg:table-cell text-muted-foreground">{totalRevenue > 0 ? `${(totalProfit / totalRevenue * 100).toFixed(1)}%` : "—"}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </CardContent>
          </Card>
        )
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared helper: load cancelled orders for a query
// ---------------------------------------------------------------------------
type CancelledOrderRow = {
  id: string;
  cancel_reason: string | null;
  closed_at: string | null;
  table_code: string;
  total: number;
  item_count: number;
  closed_by_name: string;
  items: { name: string; qty: number; unit_price: number }[];
};

// ---------------------------------------------------------------------------
// Void & Cancelled Orders — current-shift inline section
// ---------------------------------------------------------------------------
function CancelledOrdersSection({ shiftId }: { shiftId: string }) {
  const [orders, setOrders] = useState<CancelledOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const { data: ords } = await supabase
          .from("orders")
          .select("*")
          .eq("shift_id", shiftId)
          .not("is_test", "is", true)
          .eq("status", "cancelled")
          .order("closed_at", { ascending: false });

        if (!ords?.length) { setOrders([]); return; }

        const tableIds = [...new Set(ords.map((o) => o.table_id).filter(Boolean))] as string[];
        const staffIds = [...new Set(ords.map((o) => o.closed_by).filter(Boolean))] as string[];

        const [{ data: tables }, { data: staffList }, { data: items }] = await Promise.all([
          tableIds.length
            ? supabase.from("restaurant_tables").select("id,code").in("id", tableIds)
            : Promise.resolve({ data: [] as { id: string; code: string }[], error: null }),
          staffIds.length
            ? supabase.from("staff").select("id,name").in("id", staffIds)
            : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
          supabase.from("order_items").select("order_id,name_th,name_en,qty,unit_price")
            .in("order_id", ords.map((o) => o.id)),
        ]);

        const tableMap = new Map((tables ?? []).map((t) => [t.id, t.code]));
        const staffMap = new Map((staffList ?? []).map((s) => [s.id, s.name]));
        const totalsMap = new Map<string, number>();
        const itemsMap = new Map<string, { name: string; qty: number; unit_price: number }[]>();
        for (const item of items ?? []) {
          totalsMap.set(item.order_id, (totalsMap.get(item.order_id) ?? 0) + item.qty * Number(item.unit_price));
          const arr = itemsMap.get(item.order_id) ?? [];
          arr.push({ name: item.name_th || item.name_en, qty: item.qty, unit_price: Number(item.unit_price) });
          itemsMap.set(item.order_id, arr);
        }

        setOrders(ords.map((o) => ({
          id: o.id,
          cancel_reason: o.cancel_reason,
          closed_at: o.closed_at,
          table_code: o.table_id ? (tableMap.get(o.table_id) ?? "—") : "—",
          total: totalsMap.get(o.id) ?? 0,
          item_count: (itemsMap.get(o.id) ?? []).length,
          closed_by_name: o.closed_by ? (staffMap.get(o.closed_by) ?? "—") : "—",
          items: itemsMap.get(o.id) ?? [],
        })));
      } finally {
        setLoading(false);
      }
    })();
  }, [shiftId]);

  if (loading) return <p className="text-sm text-muted-foreground py-2">Loading cancelled orders…</p>;
  if (!orders.length) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2 text-destructive">
          <XCircle className="h-4 w-4" />
          Void &amp; Cancelled Orders — this shift ({orders.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5 pt-0">
        {orders.map((o) => (
          <CancelledOrderCard key={o.id} order={o} expanded={expanded === o.id} onToggle={() => setExpanded(expanded === o.id ? null : o.id)} />
        ))}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Cancelled Orders — full tab (admin / manager only) with date filter
// ---------------------------------------------------------------------------
function CancelledOrdersTab() {
  const [range, setRange] = useState<HistRange>("today");
  const [custom, setCustom] = useState<DateRange | undefined>();
  const [orders, setOrders] = useState<CancelledOrderRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const getBounds = (): [Date, Date] | null => {
    if (range === "custom") {
      if (!custom?.from) return null;
      const s = pickerBounds(custom.from, custom.to)[0];
      const e = pickerBounds(custom.from, custom.to)[1];
      return [s, e];
    }
    return histBounds(range);
  };

  const load = async () => {
    const bounds = getBounds();
    if (!bounds) return;
    setLoading(true);
    try {
      const shiftIds = await shiftIdsFor(range, bounds);
      if (!shiftIds.length) { setOrders([]); setLoaded(true); return; }
      const { data: ords } = await supabase
        .from("orders")
        .select("id,cancel_reason,closed_at,table_id,closed_by")
        .eq("status", "cancelled")
        .not("is_test", "is", true)
        .in("shift_id", shiftIds)
        .order("closed_at", { ascending: false })
        .limit(500);

      if (!ords?.length) { setOrders([]); setLoaded(true); return; }

      const tableIds = [...new Set(ords.map((o) => o.table_id).filter(Boolean))] as string[];
      const staffIds = [...new Set(ords.map((o) => o.closed_by).filter(Boolean))] as string[];

      const [{ data: tables }, { data: staffList }, { data: items }] = await Promise.all([
        tableIds.length
          ? supabase.from("restaurant_tables").select("id,code").in("id", tableIds)
          : Promise.resolve({ data: [] as { id: string; code: string }[], error: null }),
        staffIds.length
          ? supabase.from("staff").select("id,name").in("id", staffIds)
          : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
        supabase.from("order_items").select("order_id,name_th,name_en,qty,unit_price")
          .in("order_id", ords.map((o) => o.id)),
      ]);

      const tableMap = new Map((tables ?? []).map((t) => [t.id, t.code]));
      const staffMap = new Map((staffList ?? []).map((s) => [s.id, s.name]));
      const totalsMap = new Map<string, number>();
      const itemsMap = new Map<string, { name: string; qty: number; unit_price: number }[]>();
      for (const item of items ?? []) {
        totalsMap.set(item.order_id, (totalsMap.get(item.order_id) ?? 0) + item.qty * Number(item.unit_price));
        const arr = itemsMap.get(item.order_id) ?? [];
        arr.push({ name: item.name_th || item.name_en, qty: item.qty, unit_price: Number(item.unit_price) });
        itemsMap.set(item.order_id, arr);
      }

      setOrders(ords.map((o) => ({
        id: o.id,
        cancel_reason: o.cancel_reason,
        closed_at: o.closed_at,
        table_code: o.table_id ? (tableMap.get(o.table_id) ?? "—") : "—",
        total: totalsMap.get(o.id) ?? 0,
        item_count: (itemsMap.get(o.id) ?? []).length,
        closed_by_name: o.closed_by ? (staffMap.get(o.closed_by) ?? "—") : "—",
        items: itemsMap.get(o.id) ?? [],
      })));
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [range]);
  useEffect(() => { if (range === "custom" && custom?.from && custom?.to) load(); /* eslint-disable-next-line */ }, [custom]);

  const grandTotal = orders.reduce((s, o) => s + o.total, 0);

  return (
    <div className="space-y-4">
      {/* Date filter */}
      <HistoryRangeBar range={range} onRange={setRange} custom={custom} onCustom={setCustom}
        trailing={loaded ? (
          <span className="ml-1 text-xs text-muted-foreground">
            {orders.length} order{orders.length !== 1 ? "s" : ""}
            {orders.length > 0 && <> · Total <span className="font-semibold text-destructive">{thb(grandTotal)}</span></>}
          </span>
        ) : null} />

      {/* Orders list */}
      {loading && <p className="text-sm text-muted-foreground py-4 text-center">Loading…</p>}
      {loaded && !loading && (
        orders.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground text-sm">
              No cancelled orders for this period
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-1.5">
            {orders.map((o) => (
              <CancelledOrderCard key={o.id} order={o} expanded={expanded === o.id} onToggle={() => setExpanded(expanded === o.id ? null : o.id)} showDate />
            ))}
          </div>
        )
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared cancelled order card (used in both section and tab)
// ---------------------------------------------------------------------------
function CancelledOrderCard({ order: o, expanded, onToggle, showDate }: {
  order: CancelledOrderRow;
  expanded: boolean;
  onToggle: () => void;
  showDate?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Card className="hover:bg-muted/20 transition-colors cursor-pointer" onClick={onToggle}>
      <CardContent className="py-3 space-y-2">
        {/* Summary row */}
        <div className="flex items-center gap-3 text-sm">
          <div className="text-xs text-muted-foreground shrink-0 w-28 tabular-nums">
            {o.closed_at ? (
              <>
                {showDate && <div>{new Date(o.closed_at).toLocaleDateString(undefined, { timeZone: "Asia/Bangkok" })}</div>}
                <div>{new Date(o.closed_at).toLocaleTimeString([], { timeZone: "Asia/Bangkok",  hour: "2-digit", minute: "2-digit" })}</div>
              </>
            ) : "—"}
          </div>
          <span className="font-bold shrink-0 w-10">{o.table_code}</span>
          <span className="flex-1 min-w-0 text-xs text-muted-foreground italic truncate">{o.cancel_reason || "—"}</span>
          <span className="text-xs text-muted-foreground shrink-0 hidden sm:block">{o.closed_by_name}</span>
          <span className="text-xs text-muted-foreground shrink-0">{o.item_count} item{o.item_count !== 1 ? "s" : ""}</span>
          <span className="font-bold tabular-nums shrink-0 text-destructive">{thb(o.total)}</span>
        </div>
        {/* Expanded items */}
        {expanded && o.items.length > 0 && (
          <div className="border-t pt-2 space-y-1 text-xs text-muted-foreground">
            {o.items.map((it, i) => (
              <div key={i} className="flex justify-between">
                <span>{it.name} <span className="opacity-70">×{it.qty}</span></span>
                <span className="tabular-nums">{thb(it.qty * it.unit_price)}</span>
              </div>
            ))}
            <div className="flex justify-between font-semibold text-foreground border-t pt-1 mt-1">
              <span>{t("lbl_total")}</span>
              <span className="tabular-nums text-destructive">{thb(o.total)}</span>
            </div>
            <div className="text-xs mt-1">
              Cancelled by: <span className="font-medium text-foreground">{o.closed_by_name}</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CashSummary({ r, cashCount, overShortLabel }: { r: ReportData; cashCount: Record<number, number>; overShortLabel: string }) {
  const { cashTotal, expected, overShort } = calcCashSummary(cashCount, r);
  const tipsOut = cashTipsPaidOut(r);
  return (
    <div className="text-sm space-y-1 pt-3 border-t">
      <Row label="Opening float" value={thb(r.openingFloat)} />
      <Row label="Cash sales" value={thb(r.byMethod.cash)} />
      {staffCollectionRows(r, "cash").map(([label, value], index) => <Row key={`${label}-${value}-${index}`} label={label} value={value} />)}
      {tipsOut > 0 && <Row label="Tips paid out (cash)" value={`- ${thb(tipsOut)}`} />}
      <Row label="Expected" value={thb(expected)} bold />
      <Row label="Counted" value={thb(cashTotal)} />
      <Row label={overShortLabel} value={thb(overShort)} bold />
    </div>
  );
}

function SalesTipsCard({ r }: { r: ReportData }) {
  const { lang } = useI18n();
  const totalTips = cashTipsPaidOut(r);
  const qrReceived = r.byMethod.qr + r.tipTotal;
  const cardReceived = r.byMethod.card + r.cardTipTotal;
  const th = lang === "th";

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{th ? "ทิป" : "Tips"}</CardTitle>
        <p className="text-xs text-muted-foreground">
          {th
            ? "แสดงแยกจากยอดขายและจ่ายให้พนักงานเป็นเงินสด"
            : "Shown separately from sales and paid out to staff in cash."}
        </p>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Row label={th ? "ทิป QR" : "QR tips"} value={thb(r.tipTotal)} />
        <Row label={th ? "ยอดรับ QR จริง" : "Actual QR received"} value={thb(qrReceived)} bold />
        <Row label={th ? "ทิปบัตรเครดิต" : "Card tips"} value={thb(r.cardTipTotal)} />
        <Row label={th ? "ยอดรับบัตรเครดิตจริง" : "Actual card received"} value={thb(cardReceived)} bold />
        <Row label={th ? "ทิปรวม" : "Total tips"} value={thb(totalTips)} bold />
      </CardContent>
    </Card>
  );
}

function ReportCard({ r }: { r: ReportData }) {
  return (
    <Card>
      <CardContent className="py-4 space-y-1 text-sm">
        {r.paymentIssues.length > 0 && (
          <div className="mb-3 rounded-lg border-2 border-destructive bg-destructive/10 p-3 text-destructive">
            <p className="font-bold">⚠ PAYMENT CHECK FAILED — Z CLOSE BLOCKED</p>
            <p className="mt-1 text-xs">A bill and its saved payments do not match. Correct these records before closing.</p>
            <div className="mt-2 space-y-1 text-xs font-medium tabular-nums">
              {r.paymentIssues.map((issue) => (
                <div key={issue.billId} className="flex justify-between gap-3">
                  <span>Bill …{issue.billId.slice(-8)}</span>
                  <span>Bill {thb(issue.expected)} · Paid {thb(issue.paid)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <Row label="Gross sales" value={thb(r.gross)} />
        {/* Discount breakdown — simplified: by type + member, then grand total */}
        {(r.discount > 0 || r.member > 0 || r.reviewer > 0) ? (
          <>
            <div className="space-y-0.5 text-xs text-muted-foreground pl-1">
              {r.discountByType.percent > 0   && <Row label="  % Discount"      value={`- ${thb(r.discountByType.percent)}`}   />}
              {r.discountByType.fixed > 0     && <Row label="  Fixed Amount"    value={`- ${thb(r.discountByType.fixed)}`}     />}
              {r.discountByType.free_item > 0 && <Row label="  Free Item"       value={`- ${thb(r.discountByType.free_item)}`} />}
              {r.discountByType.item > 0      && <Row label="  Item Discount"  value={`- ${thb(r.discountByType.item)}`}      />}
              {r.staffTabDiscount > 0         && <Row label="  Staff Discount" value={`- ${thb(r.staffTabDiscount)}`}         />}
              {r.member > 0                   && <Row label="  Member Discount" value={`- ${thb(r.member)}`}                  />}
              {r.reviewer > 0                 && <Row label={`  Reviewer (${r.reviewerCount})`} value={`- ${thb(r.reviewer)}`} />}
            </div>
            <Row label="Total discounts" value={`- ${thb(r.discount + r.member + r.reviewer)}`} bold />
          </>
        ) : (
          <Row label="Discounts" value={thb(0)} />
        )}
        {r.coupon > 0 && (
          <Row label={`Coupon (${r.couponCount} uses)`} value={`- ${thb(r.coupon)}`} />
        )}
        {r.vatIncluded > 0 && <Row label="VAT (7%) (included)" value={thb(r.vatIncluded)} />}
        {r.vatAdded > 0 && <Row label="VAT (7%) (added)" value={thb(r.vatAdded)} />}
        <Row label="Net sales" value={thb(r.net)} bold />
        <div className="border-t pt-2 mt-2" />
        <Row label="QR PAYMENT" value={thb(r.byMethod.qr)} />
        <Row label="60/40 PAYMENT" value={thb(r.byMethod.gov_qr)} />
        <Row label="Credit card" value={thb(r.byMethod.card)} />
        <Row label="Cash" value={thb(r.byMethod.cash)} />
        {r.staffTabCharged > 0 && <Row label="Staff credit sales" value={thb(r.staffTabCharged)} />}
        {r.refunds > 0 && <Row label="Cash refunds" value={`- ${thb(r.refunds)}`} />}
        <Row label="Payment total" value={thb(reconciledPaymentTotal(r))} bold />
        <div className="border-t pt-2 mt-2" />
        <Row label="Voids & Cancellations" value={thb(r.voids)} />
        <Row label="Refunds total" value={thb(r.refunds)} />
        <Row label="Bills" value={String(r.bills)} />
        {r.cancelledCount > 0 && (
          <Row label="Cancelled orders" value={String(r.cancelledCount)} />
        )}
        {(r.takeoutTotal > 0 || r.staffMealTotal > 0) && (
          <>
            <div className="border-t pt-2 mt-2" />
            {r.takeoutTotal > 0 && <Row label="  ↳ Takeout sales" value={thb(r.takeoutTotal)} />}
            {r.staffMealTotal > 0 && <Row label="  ↳ Staff meal cost" value={thb(r.staffMealTotal)} />}
          </>
        )}
        {(r.staffTabCollections.length > 0 || r.staffTabCashCollected > 0 || r.staffTabQrCollected > 0) && (
          <>
            <div className="border-t pt-2 mt-2" />
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Staff credit collections (not sales)</div>
            {staffCollectionRows(r).map(([label, value], index) => <Row key={`${label}-${value}-${index}`} label={label} value={value} />)}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "font-bold" : ""}`}>
      <span>{label}</span><span>{value}</span>
    </div>
  );
}
