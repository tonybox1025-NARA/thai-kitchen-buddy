import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { bkkToday } from "@/lib/bkk-time";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { escapeHtml } from "@/lib/escape-html";
import { useI18n } from "@/lib/i18n";
import { publicBaseUrl } from "@/lib/public-url";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KeypadInput } from "@/components/KeypadInput";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Trash2,
  Plus,
  Printer,
  QrCode,
  Wifi,
  WifiOff,
  ChevronDown,
  LayoutGrid,
  Search,
  ImageIcon,
  Link2,
  ChevronRight,
  ChefHat,
  Copy,
  Check,
  Download,
  RefreshCw,
  Smartphone,
  KeyRound,
} from "lucide-react";
import { toast } from "sonner";
import { refreshPosCatalog, updateCachedMenuAvailability } from "@/lib/pos-assets";
import { makeDriver, printInDedicatedDocument, type DriverId } from "@/lib/print/PrintService";
import {
  canPrintDirect,
  getPrintTransport,
  setPrintTransport,
  type PrintTransport,
  getCounterLink,
  setCounterLink,
  type CounterLink,
  printDirect,
  probePrinter,
} from "@/lib/counter-printer";
import type { PrintJob } from "@/lib/print/types";
import { ReceiptPreview72, receiptToHtml } from "@/components/print/ReceiptPreview72";
import { KitchenTicketPreview72, kitchenToHtml } from "@/components/print/KitchenTicketPreview72";
import { printBurmeseEnabled, setPrintBurmeseEnabled } from "@/lib/print/print-prefs";
import {
  sampleReceipt,
  sampleKitchen,
  sampleDepartmentOrder,
  splitOrderByDepartment,
} from "@/lib/print/sampleData";
import { parseBuckets, isValidBucket, type QrTimeBucket } from "@/lib/qr-buckets";
import { isNativeApp } from "@/lib/print/native-printer";
import { AppUpdate, findPosApk, getLatestAppRelease, newerVersion, type GithubRelease } from "@/lib/app-update";
import { ManagerPinDialog } from "@/components/ManagerPinDialog";
import { useAuth } from "@/lib/auth";
// qrcode is dynamically imported inside QrCodesTab to avoid Node deps at SSR module-eval

export const Route = createFileRoute("/_app/settings")({ component: SettingsPage });

type RTable = { id: string; code: string; capacity: number };

type Menu = {
  id: string;
  category_id: string | null;
  name_th: string;
  name_en: string;
  name_my: string;
  price: number;
  cost: number;
  available: boolean;
  available_qr: boolean;
  image_url?: string | null;
  manager_menu_id?: string | null;
  is_set?: boolean;
  is_set_child?: boolean;
  sort?: number;
};

type SetCompositionRow = {
  child_menu_id: string;
  quantity: number;
  group_key: string;
  group_name: string;
  min_select: number;
  max_select: number;
  sort_order: number;
  child: { id: string; name_th: string; name_en: string; cost: number };
};

function MarginIndicator({ price, cost }: { price: number; cost: number }) {
  const { t } = useI18n();
  const margin = price > 0 ? ((price - cost) / price) * 100 : 0;
  const clamped = Math.max(0, Math.min(100, margin));
  const barColor = margin > 50 ? "bg-green-500" : margin >= 30 ? "bg-yellow-500" : "bg-red-500";
  const textColor =
    margin > 50 ? "text-green-600" : margin >= 30 ? "text-yellow-600" : "text-red-600";
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{t("set_margin")}</span>
        <span className={`font-medium ${textColor}`}>{margin.toFixed(2)}%</span>
      </div>
      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
        <div className={`h-full ${barColor} transition-all`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
type Category = {
  id: string;
  name_th: string;
  name_en: string;
  name_my: string;
  sort?: number;
  kitchen_zone_id?: string | null;
};
type KitchenZone = {
  id: string;
  name_th: string;
  name_en: string;
  sort: number;
  active: boolean;
  print_to_kitchen: boolean;
  counter_group: string;
};
// MenuIngredient as stored in state during editing (uses real DB column names: name_thai / name_english)
type MenuIngredientRow = {
  id?: string; // undefined = newly added, not yet saved
  ingredient_id: string;
  name_thai: string;
  name_english: string | null;
  unit: string;
  cost_per_unit: number;
  quantity: number;
  _deleted?: boolean; // marked for removal on save
};
type RoundingMode = "none" | "nearest_whole" | "up_whole" | "down_whole";
type Settings = {
  restaurant_name: string;
  address: string | null;
  receipt_promo: string | null;
  receipt_logo_url: string | null;
  vat_enabled: boolean;
  vat_mode: "inclusive" | "exclusive";
  vat_rate: number;
  service_fee_rate: number;
  rounding_mode: RoundingMode;
  max_discount_percent: number;
  gov_qr_enabled: boolean;
  gov_qr_label: string;
  gov_qr_customer_percent: number;
  gov_qr_government_percent: number;
  printer_counter_ip: string | null;
  printer_kitchen_ip: string | null;
  starting_cash: number;
  qr_time_buckets: QrTimeBucket[];
};
type StaffPosition = "owner" | "general_manager" | "manager" | "assistant_manager" | "supervisor" | "shift_leader" | "captain" | "staff";
type Staff = { id: string; name: string; role: "admin" | "manager" | "staff"; position: StaffPosition; active: boolean };
const STAFF_POSITIONS: { value: StaffPosition; label: string }[] = [
  { value: "owner", label: "Owner" },
  { value: "general_manager", label: "General Manager" },
  { value: "manager", label: "Manager" },
  { value: "assistant_manager", label: "Assistant Manager" },
  { value: "supervisor", label: "Supervisor" },
  { value: "shift_leader", label: "Shift Leader" },
  { value: "captain", label: "Captain" },
  { value: "staff", label: "Staff" },
];
const staffPositionLabel = (position: StaffPosition) => STAFF_POSITIONS.find((item) => item.value === position)?.label ?? position;
// Add-ons
type AddonOption = { id?: string; name: string; price: number; _deleted?: boolean };
type AddonGroup = {
  id: string;
  name: string;
  kitchen_name: string | null;
  min_select?: number;
  max_select?: number;
  addon_options: AddonOption[];
};
type EditAddonGroup = { id?: string; name: string; kitchen_name: string; min_select: number; max_select: number; options: AddonOption[] };

function SettingsPage() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState("general");

  // Allow IngredientsSection to switch to the ingredients tab
  useEffect(() => {
    const handler = () => setActiveTab("ingredients");
    window.addEventListener("pos:open-ingredients-tab", handler);
    return () => window.removeEventListener("pos:open-ingredients-tab", handler);
  }, []);

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">{t("nav_settings")}</h1>
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="general">{t("general")}</TabsTrigger>
          <TabsTrigger value="menu">{t("menu_management")}</TabsTrigger>
          <TabsTrigger value="featured">QR Featured</TabsTrigger>
          <TabsTrigger value="ingredients">{t("ingredients")}</TabsTrigger>
          <TabsTrigger value="addons">{t("add_ons")}</TabsTrigger>
          <TabsTrigger value="kitchen-zones">{t("set_kitchen_zones")}</TabsTrigger>
          <TabsTrigger value="tables">{t("set_tables")}</TabsTrigger>
          <TabsTrigger value="printers">{t("printers")}</TabsTrigger>
          <TabsTrigger value="qr">{t("qr_codes")}</TabsTrigger>
          <TabsTrigger value="staff">{t("staff")}</TabsTrigger>
          <TabsTrigger value="sync">{t("set_sync")}</TabsTrigger>
          {isNativeApp() && <TabsTrigger value="app-update">App Update</TabsTrigger>}
        </TabsList>
        <TabsContent value="general">
          <GeneralTab />
        </TabsContent>
        <TabsContent value="menu">
          <MenuTab />
        </TabsContent>
        <TabsContent value="featured">
          <QrFeaturedTab />
        </TabsContent>
        <TabsContent value="ingredients">
          <IngredientsTab />
        </TabsContent>
        <TabsContent value="addons">
          <AddonsTab />
        </TabsContent>
        <TabsContent value="kitchen-zones">
          <KitchenZonesTab />
        </TabsContent>
        <TabsContent value="tables">
          <TablesTab />
        </TabsContent>
        <TabsContent value="printers">
          <PrintersTab />
        </TabsContent>
        <TabsContent value="qr">
          <QrCodesTab />
        </TabsContent>
        <TabsContent value="staff">
          <StaffTab />
        </TabsContent>
        <TabsContent value="sync">
          <SyncTab />
        </TabsContent>
        {isNativeApp() && (
          <TabsContent value="app-update">
            <AppUpdateTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

// ── QR Featured sections (Today's Special / New Menu / Popular) ───────────────
// Self-contained curation: staff pick existing menus into the virtual sections
// shown at the top of the customer QR menu, and can rename the section titles.
// Reads/writes only the two qr_featured_* tables — never menus, categories,
// orders, or any print path.
type FeaturedSectionRow = {
  key: string;
  name_th: string;
  name_en: string;
  emoji: string | null;
  sort: number;
  enabled: boolean;
};
type FeaturedMenuRow = {
  id: string;
  name_th: string;
  name_en: string;
  price: number;
  available: boolean;
  available_qr: boolean;
};

function QrFeaturedTab() {
  const { lang } = useI18n();
  const L = (th: string, en: string) => (lang === "th" ? th : en);
  const db = supabase as any;

  const [sections, setSections] = useState<FeaturedSectionRow[]>([]);
  const [itemsBySection, setItemsBySection] = useState<Record<string, string[]>>({});
  // `${section_key}::${menu_id}` -> QR special price (null = use normal price).
  const [priceByKey, setPriceByKey] = useState<Record<string, number | null>>({});
  // Local text buffer for the price inputs, so typing doesn't fight the number state.
  const [priceEdit, setPriceEdit] = useState<Record<string, string>>({});
  const [menuById, setMenuById] = useState<Map<string, FeaturedMenuRow>>(new Map());
  const [pool, setPool] = useState<FeaturedMenuRow[]>([]);
  const [search, setSearch] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);

  const priceKey = (sectionKey: string, menuId: string) => `${sectionKey}::${menuId}`;

  const load = async () => {
    setLoading(true);
    try {
      const [{ data: sectionRows, error: secErr }, { data: itemRows }, { data: menus }] =
        await Promise.all([
          db
            .from("qr_featured_sections")
            .select("key,name_th,name_en,emoji,sort,enabled")
            .order("sort"),
          db
            .from("qr_featured_items")
            .select("section_key,menu_id,sort,price_override")
            .order("sort"),
          db
            .from("menus")
            .select("id,name_th,name_en,price,available,available_qr")
            .order("name_th"),
        ]);
      if (secErr) {
        setUnavailable(true);
        setLoading(false);
        return;
      }
      setSections((sectionRows ?? []) as FeaturedSectionRow[]);
      const grouped: Record<string, string[]> = {};
      const prices: Record<string, number | null> = {};
      const priceBuf: Record<string, string> = {};
      for (const row of (itemRows ?? []) as {
        section_key: string;
        menu_id: string;
        price_override: number | null;
      }[]) {
        (grouped[row.section_key] ??= []).push(row.menu_id);
        const k = priceKey(row.section_key, row.menu_id);
        prices[k] = row.price_override;
        priceBuf[k] = row.price_override == null ? "" : String(row.price_override);
      }
      setItemsBySection(grouped);
      setPriceByKey(prices);
      setPriceEdit(priceBuf);
      const allMenus = (menus ?? []) as FeaturedMenuRow[];
      setMenuById(new Map(allMenus.map((m) => [m.id, m])));
      setPool(allMenus.filter((m) => m.available && m.available_qr));
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchSection = (key: string, patch: Partial<FeaturedSectionRow>) =>
    setSections((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  // The show/hide toggle persists immediately (optimistic), so refreshing or
  // leaving the page keeps it off when off and on when on — without needing the
  // "Save title" button.
  const setEnabled = async (section: FeaturedSectionRow, value: boolean) => {
    patchSection(section.key, { enabled: value });
    const { error } = await db
      .from("qr_featured_sections")
      .update({ enabled: value, updated_at: new Date().toISOString() })
      .eq("key", section.key);
    if (error) {
      patchSection(section.key, { enabled: !value }); // revert on failure
      toast.error(`${L("บันทึกไม่สำเร็จ", "Save failed")}: ${error.message}`);
    }
  };

  // Save a per-item QR special price. Empty/blank clears it (back to normal price).
  const saveItemPrice = async (sectionKey: string, menuId: string) => {
    const k = priceKey(sectionKey, menuId);
    const raw = (priceEdit[k] ?? "").trim();
    const parsed = raw === "" ? null : Number(raw);
    if (parsed != null && (!Number.isFinite(parsed) || parsed < 0)) {
      toast.error(L("ราคาไม่ถูกต้อง", "Invalid price"));
      return;
    }
    if ((priceByKey[k] ?? null) === parsed) return; // no change
    setBusy(true);
    const { error } = await db
      .from("qr_featured_items")
      .update({ price_override: parsed })
      .eq("section_key", sectionKey)
      .eq("menu_id", menuId);
    setBusy(false);
    if (error) {
      toast.error(`${L("บันทึกไม่สำเร็จ", "Save failed")}: ${error.message}`);
      return;
    }
    setPriceByKey((prev) => ({ ...prev, [k]: parsed }));
    setPriceEdit((prev) => ({ ...prev, [k]: parsed == null ? "" : String(parsed) }));
    toast.success(L("บันทึกแล้ว", "Saved"));
  };

  const addItem = async (sectionKey: string, menuId: string) => {
    setBusy(true);
    const nextSort = (itemsBySection[sectionKey] ?? []).length;
    const { error } = await db
      .from("qr_featured_items")
      .insert({ section_key: sectionKey, menu_id: menuId, sort: nextSort });
    setBusy(false);
    if (error) {
      toast.error(`${L("เพิ่มไม่สำเร็จ", "Add failed")}: ${error.message}`);
      return;
    }
    setItemsBySection((prev) => ({
      ...prev,
      [sectionKey]: [...(prev[sectionKey] ?? []), menuId],
    }));
    const k = priceKey(sectionKey, menuId);
    setPriceByKey((prev) => ({ ...prev, [k]: null }));
    setPriceEdit((prev) => ({ ...prev, [k]: "" }));
    setSearch((prev) => ({ ...prev, [sectionKey]: "" }));
  };

  const removeItem = async (sectionKey: string, menuId: string) => {
    setBusy(true);
    const { error } = await db
      .from("qr_featured_items")
      .delete()
      .eq("section_key", sectionKey)
      .eq("menu_id", menuId);
    setBusy(false);
    if (error) {
      toast.error(`${L("ลบไม่สำเร็จ", "Remove failed")}: ${error.message}`);
      return;
    }
    setItemsBySection((prev) => ({
      ...prev,
      [sectionKey]: (prev[sectionKey] ?? []).filter((id) => id !== menuId),
    }));
  };

  const saveSection = async (section: FeaturedSectionRow) => {
    setBusy(true);
    const { error } = await db
      .from("qr_featured_sections")
      .update({
        name_th: section.name_th.trim(),
        name_en: section.name_en.trim(),
        emoji: section.emoji?.trim() || null,
        enabled: section.enabled,
        updated_at: new Date().toISOString(),
      })
      .eq("key", section.key);
    setBusy(false);
    if (error) {
      toast.error(`${L("บันทึกไม่สำเร็จ", "Save failed")}: ${error.message}`);
      return;
    }
    toast.success(L("บันทึกแล้ว", "Saved"));
  };

  const menuLabel = (m: FeaturedMenuRow) =>
    lang === "th" ? m.name_th || m.name_en : m.name_en || m.name_th;

  if (loading) return <p className="text-sm text-muted-foreground py-8">Loading…</p>;
  if (unavailable)
    return (
      <Card>
        <CardContent className="py-8 text-sm text-muted-foreground">
          {L(
            "ยังไม่มีตาราง QR Featured — โปรดปรับใช้ migration แล้วรีเฟรช",
            "QR Featured tables are not set up yet. Apply the migration, then refresh.",
          )}
        </CardContent>
      </Card>
    );

  return (
    <div className="space-y-5 max-w-2xl">
      <p className="text-sm text-muted-foreground">
        {L(
          "เลือกเมนูที่มีอยู่แล้วมาจัดไว้ในหมวดแนะนำ ที่แสดงด้านบนสุดของเมนู QR ของลูกค้า และแก้ชื่อหมวด (ไทย/อังกฤษ) ได้ที่นี่",
          "Pick existing menus into the featured sections shown at the top of the customer QR menu. You can also rename each section (Thai / English) here.",
        )}
      </p>
      {sections.map((section) => {
        const itemIds = itemsBySection[section.key] ?? [];
        const q = (search[section.key] ?? "").trim().toLocaleLowerCase();
        const candidates = q
          ? pool
              .filter(
                (m) =>
                  !itemIds.includes(m.id) &&
                  `${m.name_th} ${m.name_en}`.toLocaleLowerCase().includes(q),
              )
              .slice(0, 8)
          : [];
        return (
          <Card key={section.key}>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <span>{section.emoji || "⭐"}</span>
                <span>{lang === "th" ? section.name_th : section.name_en}</span>
                {!section.enabled && (
                  <span className="text-xs text-muted-foreground font-normal">
                    {L("(ซ่อน)", "(hidden)")}
                  </span>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">ไทย (TH)</Label>
                  <Input
                    value={section.name_th}
                    onChange={(e) => patchSection(section.key, { name_th: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">English (EN)</Label>
                  <Input
                    value={section.name_en}
                    onChange={(e) => patchSection(section.key, { name_en: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Emoji</Label>
                  <Input
                    value={section.emoji ?? ""}
                    onChange={(e) => patchSection(section.key, { emoji: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <Switch
                    checked={section.enabled}
                    onCheckedChange={(v) => setEnabled(section, v)}
                  />
                  <span className="text-sm">{L("แสดงให้ลูกค้า", "Show to customers")}</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => saveSection(section)}
                >
                  {L("บันทึกชื่อ", "Save title")}
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">
                  {L("เมนูในหมวดนี้", "In this section")} ({itemIds.length})
                </Label>
                {itemIds.length === 0 && (
                  <p className="text-sm text-muted-foreground">{L("ยังไม่มี", "None yet")}</p>
                )}
                {itemIds.map((id) => {
                  const m = menuById.get(id);
                  const hidden = m && (!m.available || !m.available_qr);
                  const k = priceKey(section.key, id);
                  const special = priceByKey[k] ?? null;
                  const hasSpecial = special != null && m != null && special < Number(m.price);
                  return (
                    <div key={id} className="border rounded-lg px-3 py-2 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="flex-1 text-sm truncate">
                          {m ? menuLabel(m) : id}
                          {hidden && (
                            <span className="ml-2 text-xs text-amber-600">
                              {L("(ซ่อนจาก QR)", "(hidden from QR)")}
                            </span>
                          )}
                        </span>
                        {m && (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {L("ราคาปกติ", "Normal")} ฿{Number(m.price).toFixed(0)}
                          </span>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-destructive"
                          disabled={busy}
                          onClick={() => removeItem(section.key, id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground shrink-0">
                          {L("ราคาพิเศษ", "Special price")}
                        </span>
                        <Input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          className="h-8 w-28"
                          placeholder={L("ราคาปกติ", "Normal price")}
                          value={priceEdit[k] ?? ""}
                          onChange={(e) =>
                            setPriceEdit((prev) => ({ ...prev, [k]: e.target.value }))
                          }
                          onBlur={() => saveItemPrice(section.key, id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                          }}
                        />
                        <span className="text-xs text-muted-foreground">฿</span>
                        {hasSpecial && m && (
                          <span className="text-xs flex items-center gap-1">
                            <span className="text-muted-foreground line-through">
                              ฿{Number(m.price).toFixed(0)}
                            </span>
                            <span className="text-destructive font-medium">
                              → ฿{Number(special).toFixed(0)}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{L("เพิ่มเมนู", "Add menu")}</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    placeholder={L("ค้นหาเมนู…", "Search menu…")}
                    value={search[section.key] ?? ""}
                    onChange={(e) =>
                      setSearch((prev) => ({ ...prev, [section.key]: e.target.value }))
                    }
                  />
                </div>
                {candidates.length > 0 && (
                  <div className="border rounded-lg divide-y">
                    {candidates.map((m) => (
                      <button
                        key={m.id}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 disabled:opacity-50"
                        disabled={busy}
                        onClick={() => addItem(section.key, m.id)}
                      >
                        <Plus className="h-4 w-4 text-primary shrink-0" />
                        <span className="truncate flex-1">{menuLabel(m)}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          ฿{Number(m.price).toFixed(0)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {q && candidates.length === 0 && (
                  <p className="text-xs text-muted-foreground">{L("ไม่พบเมนู", "No match")}</p>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function AppUpdateTab() {
  const [current, setCurrent] = useState("");
  const [release, setRelease] = useState<GithubRelease | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installingBridge, setInstallingBridge] = useState(false);
  const updateAvailable = !!release && !!current && newerVersion(current, release.tag_name);

  const check = async () => {
    setChecking(true);
    try {
      const [version, latest] = await Promise.all([
        AppUpdate.currentVersion(),
        getLatestAppRelease(),
      ]);
      setCurrent(version.versionName);
      setRelease(latest);
      toast.success(
        newerVersion(version.versionName, latest.tag_name)
          ? "Update available"
          : "App is up to date",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not check updates");
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void check();
  }, []);

  const installApk = async (assetName: string, setBusy: (value: boolean) => void) => {
    const apk = release?.assets.find((asset) => asset.name === assetName);
    if (!apk) {
      toast.error("This release does not contain an APK");
      return;
    }
    setBusy(true);
    try {
      const { allowed } = await AppUpdate.canInstallPackages();
      if (!allowed) {
        await AppUpdate.openInstallPermission();
        toast.info("Allow installs from LONMOH POS, then return and tap Download & Install again");
        return;
      }
      toast.info("Downloading update…");
      await AppUpdate.downloadAndInstall({ url: apk.browser_download_url });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  };

  const posApk = findPosApk(release);
  const bridgeApk = release?.assets.find((asset) =>
    /^Lonmoh-Print-Bridge-.*\.apk$/i.test(asset.name),
  );

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="h-5 w-5" />
          LONMOH POS App Update
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-4 rounded-md border p-4">
          <div>
            <p className="text-sm text-muted-foreground">Installed version</p>
            <p className="text-lg font-semibold">{current || "Checking…"}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Latest version</p>
            <p className="text-lg font-semibold">
              {release?.tag_name.replace(/^v/, "") || "Checking…"}
            </p>
          </div>
        </div>
        <div
          className={`rounded-md border p-4 ${updateAvailable ? "border-amber-400 bg-amber-50" : "border-emerald-300 bg-emerald-50"}`}
        >
          <p className="font-semibold">
            {updateAvailable ? "A new version is available" : "App is up to date"}
          </p>
          {updateAvailable && release?.body && (
            <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{release.body}</p>
          )}
        </div>
        <div className="flex gap-3">
          <Button variant="outline" onClick={check} disabled={checking}>
            <RefreshCw className={`mr-2 h-4 w-4 ${checking ? "animate-spin" : ""}`} />
            Check for updates
          </Button>
          {updateAvailable && posApk && (
            <Button
              onClick={() => void installApk(posApk.name, setInstalling)}
              disabled={installing}
            >
              <Download className="mr-2 h-4 w-4" />
              {installing ? "Downloading…" : "Update POS"}
            </Button>
          )}
          {updateAvailable && !posApk && (
            <p className="self-center text-sm font-medium text-red-600">
              POS update file is missing from this release. Please contact a manager.
            </p>
          )}
          {bridgeApk && (
            <Button
              variant="secondary"
              onClick={() => void installApk(bridgeApk.name, setInstallingBridge)}
              disabled={installingBridge}
            >
              <Download className="mr-2 h-4 w-4" />
              {installingBridge ? "Downloading…" : "Install Print Bridge"}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          The first update requires Android permission to install apps from LONMOH POS. Existing app
          data and login are preserved.
        </p>
      </CardContent>
    </Card>
  );
}

type Ingredient = {
  id: string;
  name_thai: string;
  name_english: string | null;
  unit: string;
  cost_per_unit: number;
};
// ── Ingredients master list tab ───────────────────────────────────────────────
function IngredientsTab() {
  const { t } = useI18n();
  const [list, setList] = useState<Ingredient[]>([]);
  const [edit, setEdit] = useState<Partial<Ingredient> | null>(null);
  const [search, setSearch] = useState("");

  const load = async () => {
    const { data } = await supabase.from("ingredients").select("*").order("name_thai");
    setList((data ?? []) as Ingredient[]);
  };
  useEffect(() => {
    load();
  }, []);

  const save = async () => {
    if (!edit) return;
    if (!edit.name_thai?.trim()) {
      toast.error(t("set_thai_name_required"));
      return;
    }
    const payload = {
      name_thai: edit.name_thai.trim(),
      name_english: edit.name_english?.trim() || null,
      unit: (edit.unit ?? "").trim(),
      cost_per_unit: Number(edit.cost_per_unit ?? 0),
    };
    const { error } = edit.id
      ? await supabase.from("ingredients").update(payload).eq("id", edit.id)
      : await supabase.from("ingredients").insert(payload);
    if (error) {
      toast.error(error.message);
      return;
    }
    setEdit(null);
    load();
    toast.success(t("saved"));
  };

  const del = async (i: Ingredient) => {
    if (!confirm(`${t("set_delete_q")}${i.name_thai}?`)) return;
    const { error } = await supabase.from("ingredients").delete().eq("id", i.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    load();
  };

  const q = search.trim().toLowerCase();
  const filtered = q
    ? list.filter((i) =>
        [i.name_thai, i.name_english ?? "", i.unit].some((v) =>
          v.toLowerCase().includes(q),
        ),
      )
    : list;

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Button onClick={() => setEdit({})}>
          <Plus className="h-4 w-4 mr-1" />
          {t("set_add_ingredient")}
        </Button>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("set_search_ingredients")}
            className="pl-8"
          />
        </div>
      </div>
      <div className="grid gap-2">
        {filtered.map((i) => (
          <Card key={i.id}>
            <CardContent className="py-3 flex items-center gap-4">
              <div className="flex-1 min-w-0">
                <div className="font-medium">{i.name_thai}</div>
                <div className="text-xs text-muted-foreground">{i.name_english ?? "—"}</div>
              </div>
              <div className="w-24 text-sm text-muted-foreground">{i.unit}</div>
              <div className="w-28 text-right font-bold">฿{Number(i.cost_per_unit).toFixed(2)}</div>
              <Button variant="outline" size="sm" onClick={() => setEdit(i)}>
                {t("edit")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => del(i)}>
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </CardContent>
          </Card>
        ))}
        {filtered.length === 0 && list.length > 0 && (
          <p className="text-sm text-muted-foreground">{t("set_no_search_results")}</p>
        )}
        {list.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("set_no_ingredients")}</p>
        )}
      </div>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {edit?.id ? t("set_edit_ingredient") : t("set_add_ingredient")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("set_thai_name_req")}</Label>
              <Input
                value={edit?.name_thai ?? ""}
                onChange={(e) => setEdit({ ...edit, name_thai: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("set_english_name")}</Label>
              <Input
                value={edit?.name_english ?? ""}
                onChange={(e) => setEdit({ ...edit, name_english: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("set_unit")}</Label>
                <Input
                  placeholder="กก., กรัม, ลิตร, มล., ชิ้น"
                  value={edit?.unit ?? ""}
                  onChange={(e) => setEdit({ ...edit, unit: e.target.value })}
                />
              </div>
              <div>
                <Label>{t("set_cost_per_unit")}</Label>
                <KeypadInput
                  value={edit?.cost_per_unit ?? 0}
                  onChange={(n) => setEdit({ ...edit, cost_per_unit: n })}
                  title={t("set_cost_per_unit_title")}
                  decimal
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>
              {t("cancel")}
            </Button>
            <Button onClick={save}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GeneralTab() {
  const { t } = useI18n();
  const [s, setS] = useState<Settings | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoFileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    supabase
      .from("settings")
      .select("*")
      .eq("id", 1)
      .single()
      .then(({ data }) => {
        if (!data) return;
        setS({
          ...(data as unknown as Settings),
          qr_time_buckets: parseBuckets((data as any).qr_time_buckets),
        });
      });
  }, []);
  if (!s) return null;
  // Upload a logo file to the public-assets bucket and use its public URL.
  const uploadLogo = async (file: File) => {
    setUploadingLogo(true);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const path = `receipt-logo-${Date.now()}.${ext}`;
      const { error } = await supabase.storage
        .from("public-assets")
        .upload(path, file, { cacheControl: "3600", upsert: true });
      if (error) throw error;
      const { data } = supabase.storage.from("public-assets").getPublicUrl(path);
      setS((prev) => (prev ? { ...prev, receipt_logo_url: data.publicUrl } : prev));
      toast.success(t("set_logo_uploaded"));
    } catch (e: any) {
      toast.error(e?.message ?? "Upload failed");
    } finally {
      setUploadingLogo(false);
    }
  };
  const save = async () => {
    // Drop any half-filled time windows so the report/detail views stay clean.
    const cleaned: Settings = { ...s, qr_time_buckets: s.qr_time_buckets.filter(isValidBucket) };
    const { error } = await (supabase as any).from("settings").update(cleaned).eq("id", 1);
    if (error) {
      toast.error(error.message);
      return;
    }
    setS(cleaned);
    toast.success(t("saved"));
  };
  const previewSubtotal = sampleReceipt.subtotal;
  const previewService = (previewSubtotal * Number(s.service_fee_rate ?? 0)) / 100;
  const previewVatRate = Number(s.vat_rate ?? 0);
  const previewBase = previewSubtotal + previewService;
  const previewVat = s.vat_enabled
    ? s.vat_mode === "exclusive"
      ? (previewBase * previewVatRate) / 100
      : previewBase - previewBase / (1 + previewVatRate / 100)
    : 0;
  const previewTotal = s.vat_mode === "exclusive" ? previewBase + previewVat : previewBase;
  const receiptPreview = {
    ...sampleReceipt,
    restaurant: s.restaurant_name || sampleReceipt.restaurant,
    logoUrl: s.receipt_logo_url?.trim() || undefined,
    serviceCharge: previewService,
    vatMode: s.vat_mode,
    vatRate: previewVatRate,
    vatAmount: previewVat,
    total: previewTotal,
    payments: [{ method: s.gov_qr_enabled ? "gov_qr" : "cash", amount: previewTotal }],
    change: s.gov_qr_enabled ? 0 : Math.max(0, 1000 - previewTotal),
  };
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(20rem,28rem)_minmax(0,36rem)]">
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("set_receipt_preview")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="rounded-lg border bg-muted/30 py-5">
              <ReceiptPreview72 data={receiptPreview} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("set_store_info")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>{t("restaurant_name")}</Label>
              <Input
                value={s.restaurant_name}
                onChange={(e) => setS({ ...s, restaurant_name: e.target.value })}
              />
              <p className="text-xs text-muted-foreground mt-1">
                Prints at the top of the receipt. You can use the Thai name.
              </p>
            </div>
            <div>
              <Label>{t("set_address")}</Label>
              <Input
                value={s.address ?? ""}
                onChange={(e) => setS({ ...s, address: e.target.value })}
                placeholder="224/1 บางนา บางนาเหนือ กรุงเทพมหานคร 10260"
              />
            </div>
            <div>
              <Label>{t("set_promo_line")}</Label>
              <Input
                value={s.receipt_promo ?? ""}
                onChange={(e) => setS({ ...s, receipt_promo: e.target.value })}
                placeholder="สมาชิกรับฟรี! ครบ 500 …"
              />
              <p className="text-xs text-muted-foreground mt-1">{t("set_promo_help")}</p>
            </div>
            <div>
              <Label>{t("starting_cash")}</Label>
              <KeypadInput
                value={s.starting_cash ?? 0}
                onChange={(n) => setS({ ...s, starting_cash: n })}
                title={t("starting_cash")}
              />
              <p className="text-xs text-muted-foreground mt-1">{t("starting_cash_help")}</p>
            </div>
            <Button onClick={save}>{t("save")}</Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("set_receipt_setup")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border p-3 space-y-2">
            <Label>{t("set_receipt_logo")}</Label>
            <input
              ref={logoFileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadLogo(f);
                e.currentTarget.value = "";
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => logoFileRef.current?.click()}
                disabled={uploadingLogo}
              >
                {uploadingLogo ? "Uploading…" : "Upload logo"}
              </Button>
              {s.receipt_logo_url && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setS({ ...s, receipt_logo_url: "" })}
                >
                  Clear logo
                </Button>
              )}
            </div>
            {s.receipt_logo_url && (
              <img
                src={s.receipt_logo_url}
                alt="Receipt logo"
                className="mt-1 max-h-16 rounded border bg-white p-1 object-contain"
              />
            )}
            <Input
              type="url"
              placeholder={t("set_logo_url_ph")}
              value={s.receipt_logo_url ?? ""}
              onChange={(e) => setS({ ...s, receipt_logo_url: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              Pick a PNG/JPG file, or paste a direct image URL. Wide transparent PNG works best.
            </p>
          </div>

          <div className="rounded-lg border p-3 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>{t("set_vat")}</Label>
                <p className="text-xs text-muted-foreground">
                  Enable or hide VAT on bills and receipts.
                </p>
              </div>
              <Switch
                checked={s.vat_enabled}
                onCheckedChange={(checked) => setS({ ...s, vat_enabled: checked })}
              />
            </div>
            {s.vat_enabled && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("vat_mode")}</Label>
                  <Select
                    value={s.vat_mode}
                    onValueChange={(v) => setS({ ...s, vat_mode: v as Settings["vat_mode"] })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="inclusive">{t("vat_inclusive")}</SelectItem>
                      <SelectItem value="exclusive">{t("vat_exclusive")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>{t("vat_rate")}</Label>
                  <KeypadInput
                    value={s.vat_rate}
                    onChange={(n) => setS({ ...s, vat_rate: Math.min(100, n) })}
                    title={t("vat_rate")}
                    display={(n) => `${n}%`}
                    decimal
                  />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border p-3 space-y-2">
            <Label>{t("set_service_fee")}</Label>
            <div className="grid grid-cols-[1fr_9rem] gap-3 items-center">
              <span className="text-sm text-muted-foreground">{t("set_service_rate")}</span>
              <KeypadInput
                value={s.service_fee_rate ?? 0}
                onChange={(n) => setS({ ...s, service_fee_rate: Math.min(100, n) })}
                title={t("set_service_rate")}
                display={(n) => `${n}%`}
                decimal
              />
            </div>
          </div>

          <div className="rounded-lg border p-3 space-y-2">
            <Label>{t("set_rounding")}</Label>
            <Select
              value={s.rounding_mode ?? "none"}
              onValueChange={(v) => setS({ ...s, rounding_mode: v as RoundingMode })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("set_no_rounding")}</SelectItem>
                <SelectItem value="nearest_whole">Round to nearest ฿1</SelectItem>
                <SelectItem value="up_whole">Round up to ฿1</SelectItem>
                <SelectItem value="down_whole">Round down to ฿1</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="rounded-lg border p-3 space-y-2">
            <Label>{t("set_using_discounts")}</Label>
            <div className="grid grid-cols-[1fr_9rem] gap-3 items-center">
              <span className="text-sm text-muted-foreground">Maximum discount per bill (%)</span>
              <KeypadInput
                value={s.max_discount_percent ?? 100}
                onChange={(n) => setS({ ...s, max_discount_percent: Math.min(100, n) })}
                title={t("set_max_discount")}
                display={(n) => `${n}%`}
                decimal
              />
            </div>
          </div>

          <div className="rounded-lg border p-3 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>{t("set_gov_qr")}</Label>
                <p className="text-xs text-muted-foreground">
                  A named QR payment (e.g. 60/40). The cashier enters the amount the customer uses;
                  the balance is paid by cash or card.
                </p>
              </div>
              <Switch
                checked={s.gov_qr_enabled ?? false}
                onCheckedChange={(checked) => setS({ ...s, gov_qr_enabled: checked })}
              />
            </div>
            {s.gov_qr_enabled && (
              <div className="sm:max-w-[12rem]">
                <Label>{t("lbl_label")}</Label>
                <Input
                  value={s.gov_qr_label ?? "60/40"}
                  onChange={(e) => setS({ ...s, gov_qr_label: e.target.value })}
                />
              </div>
            )}
          </div>

          <div className="rounded-lg border p-3 space-y-3">
            <div>
              <Label>{t("set_qr_by_time")}</Label>
              <p className="text-xs text-muted-foreground">
                Split the QR payment total into time windows on the QR detail page and the X/Z
                report. Add an optional label (e.g. "OPEN-23:00") to name each window.
              </p>
            </div>
            {s.qr_time_buckets.length > 0 && (
              <div className="space-y-2">
                {s.qr_time_buckets.map((b, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input
                      type="time"
                      value={b.start}
                      onChange={(e) =>
                        setS({
                          ...s,
                          qr_time_buckets: s.qr_time_buckets.map((x, j) =>
                            j === i ? { ...x, start: e.target.value } : x,
                          ),
                        })
                      }
                      className="w-28 shrink-0"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="time"
                      value={b.end}
                      onChange={(e) =>
                        setS({
                          ...s,
                          qr_time_buckets: s.qr_time_buckets.map((x, j) =>
                            j === i ? { ...x, end: e.target.value } : x,
                          ),
                        })
                      }
                      className="w-28 shrink-0"
                    />
                    <Input
                      type="text"
                      placeholder={t("set_label_optional")}
                      value={b.label ?? ""}
                      onChange={(e) =>
                        setS({
                          ...s,
                          qr_time_buckets: s.qr_time_buckets.map((x, j) =>
                            j === i ? { ...x, label: e.target.value } : x,
                          ),
                        })
                      }
                      className="flex-1 min-w-0"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      onClick={() =>
                        setS({ ...s, qr_time_buckets: s.qr_time_buckets.filter((_, j) => j !== i) })
                      }
                      aria-label="Remove time window"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setS({ ...s, qr_time_buckets: [...s.qr_time_buckets, { start: "", end: "" }] })
              }
            >
              <Plus className="h-4 w-4 mr-1" />
              Add time window
            </Button>
          </div>

          <Button onClick={save}>{t("save")}</Button>
        </CardContent>
      </Card>
    </div>
  );
}

function PrintersTab() {
  const { t } = useI18n();
  const [s, setS] = useState<Settings | null>(null);
  const [recentJobs, setRecentJobs] = useState<Array<{
    id: string;
    printer: string;
    status: string;
    printed_at: string | null;
    created_at: string;
    error: string | null;
    payload: unknown;
  }>>([]);

  const loadRecentJobs = async () => {
    const { data, error } = await supabase
      .from("print_jobs")
      .select("id,printer,status,printed_at,created_at,error,payload")
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) {
      toast.error(`Print queue read failed: ${error.message}`);
      return;
    }
    setRecentJobs((data ?? []) as typeof recentJobs);
  };

  useEffect(() => {
    supabase
      .from("settings")
      .select("*")
      .eq("id", 1)
      .single()
      .then(({ data }) => setS(data as unknown as Settings));
    void loadRecentJobs();
  }, []);

  if (!s) return null;
  const save = async () => {
    const { error } = await supabase
      .from("settings")
      .update({
        printer_counter_ip: s.printer_counter_ip,
        printer_kitchen_ip: s.printer_kitchen_ip,
      })
      .eq("id", 1);
    if (error) {
      toast.error(`Save failed: ${error.message}`);
      return;
    }
    toast.success(t("saved"));
  };

  const sendTestPrint = async () => {
    await supabase.from("print_jobs").insert({
      printer: "counter",
      payload: {
        kind: "receipt",
        restaurant: "TEST PRINT",
        table: "T01",
        items: [{ name_en: "Test Item", qty: 1, unit_price: 99 }],
        total: 99,
        vatAmount: 0,
        vat_mode: "inclusive",
        payments: [{ method: "cash", amount: 99 }],
      },
    });
    toast.success(t("set_test_queued"));
  };

  const recentJob = recentJobs[0] ?? null;
  const bridgeAlive = recentJob && new Date(recentJob.printed_at ?? 0).getTime() > Date.now() - 60_000;

  return (
    <div className="space-y-4 mt-4">
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Printer className="h-4 w-4" /> Printer Settings — ESC/POS (port 9100)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label>{t("printer_counter_ip")} — Receipt (Q80A)</Label>
            <Input
              placeholder="192.168.1.220"
              value={s.printer_counter_ip ?? ""}
              onChange={(e) => setS({ ...s, printer_counter_ip: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("printer_kitchen_ip")} — Kitchen ticket</Label>
            <Input
              placeholder="192.168.1.221"
              value={s.printer_kitchen_ip ?? ""}
              onChange={(e) => setS({ ...s, printer_kitchen_ip: e.target.value })}
            />
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <div className="flex items-center gap-2 font-medium">
              {bridgeAlive ? (
                <>
                  <Wifi className="h-4 w-4 text-green-500" />
                  <span className="text-green-600">{t("set_bridge_online")}</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-4 w-4 text-muted-foreground" />
                  <span className="text-muted-foreground">{t("set_bridge_offline")}</span>
                </>
              )}
            </div>
            <p className="text-muted-foreground">
              Run the bridge on any device on the same LAN as the printer:
            </p>
            <code className="block bg-muted rounded px-2 py-1 text-xs select-all">
              npm run print-bridge
            </code>
          </div>

          <div className="flex gap-2">
            <Button onClick={save}>{t("save")}</Button>
            <Button variant="outline" onClick={sendTestPrint}>
              <Printer className="h-4 w-4 mr-2" /> Test print
            </Button>
          </div>

          <div className="rounded-lg border p-3 text-sm space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Recent print jobs</span>
              <Button variant="ghost" size="sm" onClick={() => void loadRecentJobs()}>
                Refresh
              </Button>
            </div>
            {recentJobs.length === 0 ? (
              <p className="text-muted-foreground">No visible print jobs</p>
            ) : (
              recentJobs.map((job) => {
                const payload = job.payload && typeof job.payload === "object"
                  ? (job.payload as Record<string, unknown>)
                  : {};
                return (
                  <div key={job.id} className="rounded border bg-muted/20 p-2">
                    <div className="flex justify-between gap-2 font-medium">
                      <span>{job.printer} · {String(payload.kind ?? "unknown")}</span>
                      <span>{job.status}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(job.created_at).toLocaleTimeString(undefined, { timeZone: "Asia/Bangkok" })} · {String(payload.table ?? "—")}
                    </div>
                    {job.error && <div className="mt-1 text-xs text-destructive break-words">{job.error}</div>}
                  </div>
                );
              })
            )}
          </div>
        </CardContent>
      </Card>

      <DirectPrintCard />

      <BrowserPrintTestCard />
    </div>
  );
}

function KitchenZonesTab() {
  const { t, lang } = useI18n();
  const [zones, setZones] = useState<KitchenZone[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [edit, setEdit] = useState<Partial<KitchenZone> | null>(null);

  const load = async () => {
    const [{ data: z }, { data: c }] = await Promise.all([
      supabase.from("kitchen_zones").select("*").order("sort"),
      supabase
        .from("categories")
        .select("id,name_th,name_en,name_my,sort,kitchen_zone_id")
        .order("sort"),
    ]);
    setZones((z ?? []) as KitchenZone[]);
    setCats((c ?? []) as Category[]);
  };

  useEffect(() => {
    load();
  }, []);

  const saveZone = async () => {
    if (!edit?.name_th?.trim() || !edit?.name_en?.trim()) {
      toast.error(t("set_zone_name_required"));
      return;
    }
    const payload = {
      name_th: edit.name_th.trim(),
      name_en: edit.name_en.trim(),
      sort: Number(edit.sort ?? zones.length * 10 + 10),
      active: edit.active ?? true,
      print_to_kitchen: edit.print_to_kitchen ?? true,
      counter_group: edit.counter_group ?? "food",
    };
    const { error } = edit.id
      ? await supabase.from("kitchen_zones").update(payload).eq("id", edit.id)
      : await supabase.from("kitchen_zones").insert(payload);
    if (error) {
      toast.error(error.message);
      return;
    }
    setEdit(null);
    await load();
    toast.success(t("saved"));
  };

  const deleteZone = async (zone: KitchenZone) => {
    if (!confirm(`Delete ${zone.name_en}? Categories assigned to it will become unassigned.`))
      return;
    const { error } = await supabase.from("kitchen_zones").delete().eq("id", zone.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await load();
  };

  const assignCategory = async (categoryId: string, zoneId: string) => {
    const value = zoneId === "__none__" ? null : zoneId;
    const { error } = await supabase
      .from("categories")
      .update({ kitchen_zone_id: value })
      .eq("id", categoryId);
    if (error) {
      toast.error(error.message);
      return;
    }
    setCats((prev) =>
      prev.map((c) => (c.id === categoryId ? { ...c, kitchen_zone_id: value } : c)),
    );
  };

  const zoneName = (z: KitchenZone) => (lang === "th" ? z.name_th : z.name_en);
  const catName = (c: Category) => (lang === "th" ? c.name_th : c.name_en);

  const kitchenZones = zones.filter((z) => z.print_to_kitchen);
  const frontZones = zones.filter((z) => !z.print_to_kitchen);
  const zoneRow = (zone: KitchenZone) => (
    <div key={zone.id} className="flex items-center gap-3 rounded-lg border p-3">
      <div className="flex-1 min-w-0">
        <div className="font-semibold truncate">{zoneName(zone)}</div>
        <div className="text-xs text-muted-foreground truncate">
          {zone.name_th} · {t("lbl_sort")} {zone.sort}
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={() => setEdit(zone)}>
        {t("edit")}
      </Button>
      <Button variant="ghost" size="icon" onClick={() => deleteZone(zone)}>
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
    </div>
  );

  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base">🍳 Kitchen zones</CardTitle>
              <Button
                size="sm"
                onClick={() =>
                  setEdit({ active: true, print_to_kitchen: true, sort: zones.length * 10 + 10 })
                }
              >
                <Plus className="h-4 w-4 mr-1" />
                {t("set_add_zone")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Prints to the kitchen printer — each its own ticket — plus a copy on the counter FOOD
              ticket.
            </p>
          </CardHeader>
          <CardContent className="space-y-2">
            {kitchenZones.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("set_no_zones")}</p>
            )}
            {kitchenZones.map(zoneRow)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base">🧾 Front zones</CardTitle>
              <Button
                size="sm"
                onClick={() =>
                  setEdit({ active: true, print_to_kitchen: false, sort: zones.length * 10 + 10 })
                }
              >
                <Plus className="h-4 w-4 mr-1" />
                {t("set_add_zone")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Counter only — all front zones are combined into one FRONT ticket.
            </p>
          </CardHeader>
          <CardContent className="space-y-2">
            {frontZones.length === 0 && (
              <p className="text-sm text-muted-foreground">No front zones yet.</p>
            )}
            {frontZones.map(zoneRow)}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("set_assign_zones")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {cats.map((cat) => (
            <div
              key={cat.id}
              className="grid grid-cols-[1fr_14rem] gap-3 items-center rounded-lg border p-3"
            >
              <div className="min-w-0">
                <div className="font-medium truncate">{catName(cat)}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {cat.name_th} · {cat.name_en}
                </div>
              </div>
              <Select
                value={cat.kitchen_zone_id ?? "__none__"}
                onValueChange={(v) => assignCategory(cat.id, v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("set_unassigned")}</SelectItem>
                  {zones.map((zone) => (
                    <SelectItem key={zone.id} value={zone.id}>
                      {zoneName(zone)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </CardContent>
      </Card>

      <Dialog open={!!edit} onOpenChange={(open) => !open && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{edit?.id ? t("set_edit_zone") : t("set_add_zone_title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("set_thai_name")}</Label>
              <Input
                value={edit?.name_th ?? ""}
                onChange={(e) => setEdit({ ...edit, name_th: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("set_english_name")}</Label>
              <Input
                value={edit?.name_en ?? ""}
                onChange={(e) => setEdit({ ...edit, name_en: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("lbl_sort")}</Label>
              <KeypadInput
                value={edit?.sort ?? 0}
                onChange={(n) => setEdit({ ...edit, sort: n })}
                title={t("lbl_sort")}
                display={(n) => String(n)}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label>{t("active")}</Label>
              <Switch
                checked={edit?.active ?? true}
                onCheckedChange={(checked) => setEdit({ ...edit, active: checked })}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label>{t("send_to_kitchen")}</Label>
                <p className="text-xs text-muted-foreground">{t("set_send_kitchen_help")}</p>
              </div>
              <Switch
                checked={edit?.print_to_kitchen ?? true}
                onCheckedChange={(checked) => setEdit({ ...edit, print_to_kitchen: checked })}
              />
            </div>
            <p className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
              <strong>On = Kitchen zone</strong> — prints its own kitchen ticket, and its food is
              also copied onto the counter FOOD ticket for the waitress.
              <br />
              <strong>Off = Front zone</strong> — combines all counter items (rice, drinks, alcohol,
              snacks, etc.) onto one FRONT ticket.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>
              {t("cancel")}
            </Button>
            <Button onClick={saveZone}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Direct printing = the Android app composes ESC/POS (raster, so Thai + Burmese
// print) and writes straight to the printer over LAN/USB/SUNMI. No bridge machine.
// Only works inside the APK; a browser always falls back to the print_jobs queue.
function DirectPrintCard() {
  const { t } = useI18n();
  const [transport, setTransport] = useState<PrintTransport>(getPrintTransport());
  const [link, setLink] = useState<CounterLink>(getCounterLink());
  const [burmese, setBurmese] = useState<boolean>(printBurmeseEnabled());
  const [busy, setBusy] = useState<string | null>(null);
  const native = canPrintDirect();

  const chooseBurmese = (on: boolean) => {
    setPrintBurmeseEnabled(on);
    setBurmese(on);
  };

  const chooseTransport = (direct: boolean) => {
    const next: PrintTransport = direct ? "direct" : "queue";
    setPrintTransport(next);
    setTransport(next);
  };
  const chooseLink = (usb: boolean) => {
    const next: CounterLink = usb ? "usb" : "network";
    setCounterLink(next);
    setLink(next);
  };

  const testCounter = async () => {
    setBusy("counter");
    try {
      await printDirect("counter", {
        kind: "receipt",
        restaurant: "ล้นหม้อ · LONMOH",
        table: "TEST",
        items: [{ name_th: "ผัดไทยกุ้งสด", name_en: "Pad Thai", qty: 1, unit_price: 120 }],
        total: 120,
        payments: [{ method: "cash", amount: 120 }],
      });
      toast.success("Test receipt sent ✓");
    } catch (e: any) {
      toast.error(e?.message ?? "Print failed");
    } finally {
      setBusy(null);
    }
  };

  const testKitchen = async () => {
    setBusy("kitchen");
    try {
      await printDirect("kitchen", {
        kind: "order_ticket",
        table: "TEST",
        order_type: "new",
        source: "pos",
        sent_at: new Date().toISOString(),
        lines: [
          {
            qty: 2,
            name_th: "ผัดกะเพราหมู",
            name_my: "ဝက်သားနှင့်ကြက်သွန်ဖြူကြော်",
            name_en: "Basil Pork",
          },
        ],
      });
      toast.success("Test kitchen ticket (TH + MY) sent ✓");
    } catch (e: any) {
      toast.error(e?.message ?? "Print failed");
    } finally {
      setBusy(null);
    }
  };

  const probe = async (printer: "counter" | "kitchen") => {
    setBusy(`probe-${printer}`);
    try {
      const r = await probePrinter(printer);
      if (r.reachable) toast.success(`${printer} printer reachable ✓`);
      else toast.error(`${printer}: ${r.error ?? "unreachable"}`);
    } catch (e: any) {
      toast.error(e?.message ?? "Probe failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Printer className="h-4 w-4" /> Direct printing (this device)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!native && (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
            Direct printing runs only inside the LONMOH POS Android app. In a browser, jobs go to
            the print queue.
          </div>
        )}
        <div className="flex items-center justify-between">
          <div>
            <Label>Print directly from this device</Label>
            <p className="text-xs text-muted-foreground">
              Off = queue jobs for the bridge (default).
            </p>
          </div>
          <Switch
            checked={transport === "direct"}
            onCheckedChange={chooseTransport}
            disabled={!native}
          />
        </div>
        <div className="flex items-center justify-between">
          <div>
            <Label>Counter printer over USB</Label>
            <p className="text-xs text-muted-foreground">
              Off = LAN (recommended). On = USB cable to this tablet.
            </p>
          </div>
          <Switch checked={link === "usb"} onCheckedChange={chooseLink} disabled={!native} />
        </div>
        <div className="flex items-center justify-between">
          <div>
            <Label>Print Burmese on tickets · พิมพ์ภาษาพม่าบนใบออเดอร์</Label>
            <p className="text-xs text-muted-foreground">
              On = Burmese line under the Thai name (kitchen &amp; front, incl. QR orders).
              Off = Thai only. Per device.
            </p>
          </div>
          <Switch checked={burmese} onCheckedChange={chooseBurmese} />
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={testCounter} disabled={!native || !!busy}>
            <Printer className="h-4 w-4 mr-2" /> Test receipt
          </Button>
          <Button variant="outline" size="sm" onClick={testKitchen} disabled={!native || !!busy}>
            <Printer className="h-4 w-4 mr-2" /> Test kitchen (TH+MY)
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => probe("counter")}
            disabled={!native || !!busy}
          >
            Probe counter
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => probe("kitchen")}
            disabled={!native || !!busy}
          >
            Probe kitchen
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function BrowserPrintTestCard() {
  const { t } = useI18n();
  const [driver, setDriver] = useState<DriverId>("browser");
  const [preview, setPreview] = useState<null | "receipt" | "kitchen">(null);
  const [splitPreview, setSplitPreview] = useState(false);
  const nav = useNavigate();

  const splitTickets = splitOrderByDepartment(sampleDepartmentOrder);

  const renderHtml = (job: PrintJob) =>
    job.kind === "receipt" ? receiptToHtml(job.data) : kitchenToHtml(job.data);

  // SUNMI Android Chrome captures the current page DOM when window.print() is
  // called — even from a hidden iframe. Test buttons now NAVIGATE to a
  // dedicated print-only route (/print-test/...) so window.print() only sees
  // the receipt/ticket content.
  const openTest = (kind: "receipt" | "kitchen-ticket" | "department-split", mode: string) => {
    try {
      if (driver !== "browser") {
        const drv = makeDriver(driver, renderHtml);
        const job: PrintJob =
          kind === "receipt"
            ? { kind: "receipt", target: "counter", data: sampleReceipt }
            : { kind: "kitchen_ticket", target: "kitchen", data: sampleKitchen };
        void drv.print(job);
        return;
      }
      nav({
        to: "/print-test/$kind",
        params: { kind },
        search: { mode, auto: false },
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const run = (kind: "receipt" | "kitchen_ticket") =>
    openTest(
      kind === "receipt" ? "receipt" : "kitchen-ticket",
      kind === "receipt" ? "counter-test" : "kitchen-test",
    );

  const runSplit = () => openTest("department-split", "test");
  const printAllSplit = () => openTest("department-split", "test");

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Printer className="h-4 w-4" /> Browser Print Test (Phase 1)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <Label>{t("set_driver")}</Label>
          <Select value={driver} onValueChange={(v) => setDriver(v as DriverId)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="browser">Browser (window.print)</SelectItem>
              <SelectItem value="queue">Queue (print_jobs) — stub</SelectItem>
              <SelectItem value="android">Android bridge — stub</SelectItem>
              <SelectItem value="network">Network ESC/POS — stub</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground mt-1">
            Only the Browser driver is implemented in Phase 1. Other drivers will throw.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setPreview("receipt")}>
            Preview Counter Receipt (72mm)
          </Button>
          <Button variant="outline" onClick={() => setPreview("kitchen")}>
            Preview Kitchen Ticket (72mm)
          </Button>
          <Button onClick={() => run("receipt")}>
            <Printer className="h-4 w-4 mr-2" /> Test Counter Receipt
          </Button>
          <Button onClick={() => run("kitchen_ticket")}>
            <Printer className="h-4 w-4 mr-2" /> Test Kitchen Ticket
          </Button>
          <Button variant="outline" onClick={() => setSplitPreview(true)}>
            Preview Department Split Tickets
          </Button>
          <Button onClick={runSplit}>
            <Printer className="h-4 w-4 mr-2" /> Test Department Split Tickets
          </Button>
        </div>

        <p className="text-xs text-muted-foreground border-l-2 border-primary/40 pl-2">
          For Chrome print preview, choose the thermal printer and set paper size to 72mm/80mm if
          available.
        </p>
        <p className="text-xs text-muted-foreground border-l-2 border-amber-500/60 pl-2">
          Desktop PDF preview may show the receipt on A4. On SUNMI/thermal printer, choose the
          72mm/80mm paper size if available.
        </p>
        <p className="text-xs text-muted-foreground border-l-2 border-blue-500/60 pl-2">
          "Test Department Split Tickets" opens one browser print dialog per department in sequence.
          This simulates the future Android/Network bridge that will dispatch one job per station
          printer.
        </p>

        <Dialog open={preview !== null} onOpenChange={(o) => !o && setPreview(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {preview === "receipt"
                  ? "Counter Receipt — 72mm preview"
                  : "Kitchen Ticket — 72mm preview"}
              </DialogTitle>
            </DialogHeader>
            <div className="bg-muted/30 p-3 rounded max-h-[60vh] overflow-auto">
              {preview === "receipt" && <ReceiptPreview72 data={sampleReceipt} />}
              {preview === "kitchen" && <KitchenTicketPreview72 data={sampleKitchen} />}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Shown at actual 72mm width. Desktop PDF preview may still render on A4 — pick a
              72mm/80mm paper size on a thermal printer.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPreview(null)}>
                {t("close")}
              </Button>
              <Button
                onClick={async () => {
                  const kind = preview === "receipt" ? "receipt" : "kitchen_ticket";
                  setPreview(null);
                  await new Promise((r) => setTimeout(r, 100));
                  await run(kind);
                }}
              >
                <Printer className="h-4 w-4 mr-2" /> Print
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={splitPreview} onOpenChange={setSplitPreview}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                Department Split Tickets — Table {sampleDepartmentOrder.table} ·{" "}
                {sampleDepartmentOrder.orderNo}
              </DialogTitle>
            </DialogHeader>
            <div className="bg-muted/30 p-3 rounded max-h-[65vh] overflow-auto flex flex-col items-center gap-6">
              {splitTickets.map((t, i) => (
                <div key={i} className="flex flex-col items-center gap-2 w-full">
                  <div className="print:hidden text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    {t.department} — Ticket {t.ticketIndex}/{t.ticketTotal}
                  </div>
                  <div className="border border-dashed border-border bg-white p-2 rounded">
                    <KitchenTicketPreview72 data={t} />
                  </div>
                  {i < splitTickets.length - 1 && (
                    <div className="print:hidden w-full border-t border-dashed border-border mt-2" />
                  )}
                </div>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              All {splitTickets.length} department tickets stacked for inspection. "Print All" sends
              them as one browser print job with page breaks between tickets, so the thermal printer
              cuts/separates per ticket. Labels above each ticket are hidden during print.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSplitPreview(false)}>
                {t("close")}
              </Button>
              <Button
                onClick={async () => {
                  setSplitPreview(false);
                  await new Promise((r) => setTimeout(r, 100));
                  await printAllSplit();
                }}
              >
                <Printer className="h-4 w-4 mr-2" /> Print All ({splitTickets.length})
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

// ── Ingredients section inside the menu edit dialog ──────────────────────────
function IngredientsSection({
  menuId,
  rows,
  onChange,
}: {
  menuId: string | undefined;
  rows: MenuIngredientRow[];
  onChange: (rows: MenuIngredientRow[]) => void;
}) {
  const { t, lang } = useI18n();
  const [allIngredients, setAllIngredients] = useState<Ingredient[]>([]);
  const [search, setSearch] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [addQty, setAddQty] = useState("1");
  const [selectedIngredient, setSelectedIngredient] = useState<Ingredient | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Load all ingredients for the picker
  useEffect(() => {
    supabase
      .from("ingredients")
      .select("*")
      .order("name_thai")
      .then(({ data }: any) => {
        setAllIngredients((data ?? []) as Ingredient[]);
      });
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const visible = rows.filter((r) => !r._deleted);

  // Filtered ingredient list for dropdown (exclude already-added ones)
  const addedIds = new Set(visible.map((r) => r.ingredient_id));
  const filtered = allIngredients.filter(
    (ing) =>
      !addedIds.has(ing.id) &&
      (search === "" ||
        ing.name_thai.toLowerCase().includes(search.toLowerCase()) ||
        (ing.name_english ?? "").toLowerCase().includes(search.toLowerCase())),
  );

  const handleSelectIngredient = (ing: Ingredient) => {
    setSelectedIngredient(ing);
    setSearch(lang === "th" ? ing.name_thai : (ing.name_english ?? ing.name_thai));
    setShowDropdown(false);
  };

  const handleAdd = () => {
    if (!selectedIngredient) return;
    const qty = parseFloat(addQty) || 1;
    const newRow: MenuIngredientRow = {
      ingredient_id: selectedIngredient.id,
      name_thai: selectedIngredient.name_thai,
      name_english: selectedIngredient.name_english,
      unit: selectedIngredient.unit,
      cost_per_unit: selectedIngredient.cost_per_unit,
      quantity: qty,
    };
    onChange([...rows, newRow]);
    setSelectedIngredient(null);
    setSearch("");
    setAddQty("1");
  };

  const handleRemove = (idx: number) => {
    const target = visible[idx];
    if (target.id) {
      // existing DB row — mark deleted
      onChange(rows.map((r) => (r === target ? { ...r, _deleted: true } : r)));
    } else {
      // new row — just filter out
      onChange(rows.filter((r) => r !== target));
    }
  };

  const handleQtyChange = (idx: number, val: string) => {
    const target = visible[idx];
    const qty = parseFloat(val) || 0;
    onChange(rows.map((r) => (r === target ? { ...r, quantity: qty } : r)));
  };

  const totalCost = visible.reduce((s, r) => s + r.quantity * r.cost_per_unit, 0);

  return (
    <div className="space-y-3 pt-1">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-semibold">{t("ingredients")}</Label>
        {visible.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {t("total_cost")}: ฿{totalCost.toFixed(2)}
          </span>
        )}
      </div>

      {/* Existing ingredient rows */}
      {visible.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("no_ingredients")}</p>
      ) : (
        <div className="space-y-2">
          {visible.map((row, idx) => (
            <div key={row.ingredient_id} className="flex items-center gap-2 text-sm">
              <div className="flex-1 min-w-0">
                <span className="font-medium">
                  {lang === "th" ? row.name_thai : (row.name_english ?? row.name_thai)}
                </span>
                <span className="text-muted-foreground ml-1 text-xs">
                  ฿{Number(row.cost_per_unit).toFixed(2)}/{row.unit}
                </span>
              </div>
              <Input
                type="number"
                min="0"
                step="0.001"
                value={row.quantity}
                onChange={(e) => handleQtyChange(idx, e.target.value)}
                className="w-20 h-7 text-xs"
              />
              <span className="text-xs text-muted-foreground w-8">{row.unit}</span>
              <span className="text-xs w-16 text-right">
                ฿{(row.quantity * row.cost_per_unit).toFixed(2)}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                onClick={() => handleRemove(idx)}
              >
                <Trash2 className="h-3 w-3 text-destructive" />
              </Button>
            </div>
          ))}
          <div className="flex justify-end pt-1 border-t text-sm font-medium">
            <span>
              {t("total_cost")}: ฿{totalCost.toFixed(2)}
            </span>
          </div>
        </div>
      )}

      {/* Add ingredient row */}
      <div className="flex items-start gap-2 pt-1 border-t">
        <div className="relative flex-1" ref={dropdownRef}>
          <div className="relative">
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelectedIngredient(null);
                setShowDropdown(true);
              }}
              onFocus={() => setShowDropdown(true)}
              placeholder={t("select_ingredient")}
              className="h-8 text-xs pr-6"
            />
            <ChevronDown className="absolute right-2 top-2 h-4 w-4 text-muted-foreground pointer-events-none" />
          </div>
          {showDropdown && (
            <div className="absolute z-50 w-full mt-1 bg-background border rounded-md shadow-md max-h-44 overflow-y-auto text-sm">
              {filtered.length === 0 ? (
                <div className="px-3 py-2 text-muted-foreground text-xs">{t("no_data")}</div>
              ) : (
                filtered.map((ing) => (
                  <button
                    key={ing.id}
                    type="button"
                    className="w-full text-left px-3 py-1.5 hover:bg-muted flex items-center justify-between gap-2"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectIngredient(ing);
                    }}
                  >
                    <span>
                      {lang === "th" ? ing.name_thai : (ing.name_english ?? ing.name_thai)}
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      ฿{Number(ing.cost_per_unit).toFixed(2)}/{ing.unit}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <Input
          type="number"
          min="0"
          step="0.001"
          value={addQty}
          onChange={(e) => setAddQty(e.target.value)}
          placeholder={t("qty_label")}
          className="w-20 h-8 text-xs"
        />
        <Button
          size="sm"
          className="h-8 text-xs shrink-0"
          onClick={handleAdd}
          disabled={!selectedIngredient}
        >
          <Plus className="h-3 w-3 mr-1" />
          {t("add")}
        </Button>
      </div>

      {/* Link to manage ingredients master list */}
      <p className="text-[11px] text-muted-foreground">
        {t("manage_ingredients")}:{" "}
        <button
          type="button"
          className="underline hover:text-foreground"
          onClick={() => {
            // Open ingredients management tab — passed via custom event so MenuTab can hear it
            window.dispatchEvent(new CustomEvent("pos:open-ingredients-tab"));
          }}
        >
          {t("nav_settings")} → {t("ingredients")}
        </button>
      </p>
    </div>
  );
}

// ── Add-ons tab ───────────────────────────────────────────────────────────────
function AddonsTab() {
  const { t, lang } = useI18n();
  const L = (th: string, en: string) => (lang === "th" ? th : en);
  const db = supabase as any;
  const [groups, setGroups] = useState<AddonGroup[]>([]);
  const [editGroup, setEditGroup] = useState<EditAddonGroup | null>(null);
  const [search, setSearch] = useState("");

  const load = async () => {
    const { data } = await db.from("addon_groups").select("*, addon_options(*)").order("name");
    setGroups((data ?? []) as AddonGroup[]);
  };
  useEffect(() => {
    load();
  }, []);

  const openAdd = () =>
    setEditGroup({ name: "", kitchen_name: "", min_select: 0, max_select: 1, options: [{ name: "", price: 0 }] });

  const openEdit = (g: AddonGroup) =>
    setEditGroup({
      id: g.id,
      name: g.name,
      kitchen_name: g.kitchen_name ?? "",
      min_select: g.min_select ?? 0,
      max_select: g.max_select ?? 1,
      options: g.addon_options.map((o) => ({ id: o.id, name: o.name, price: o.price })),
    });

  const saveGroup = async () => {
    if (!editGroup) return;
    if (!editGroup.name.trim()) {
      toast.error(t("set_group_name_required"));
      return;
    }

    const choiceCount = editGroup.options.filter((o) => !o._deleted && o.name.trim()).length;
    const maxSelect = Math.max(1, Math.floor(editGroup.max_select));
    const minSelect = Math.max(0, Math.floor(editGroup.min_select));
    if (minSelect > maxSelect || minSelect > choiceCount) {
      toast.error(L("ขั้นต่ำต้องไม่เกินจำนวนสูงสุดและจำนวนตัวเลือก", "Minimum cannot exceed the maximum or the number of options"));
      return;
    }
    const groupPayload = {
      name: editGroup.name.trim(),
      kitchen_name: editGroup.kitchen_name.trim() || null,
      min_select: minSelect,
      max_select: maxSelect,
    };

    let groupId = editGroup.id;
    if (groupId) {
      const { error } = await db.from("addon_groups").update(groupPayload).eq("id", groupId);
      if (error) {
        toast.error(error.message);
        return;
      }
    } else {
      const { data, error } = await db
        .from("addon_groups")
        .insert(groupPayload)
        .select("id")
        .single();
      if (error) {
        toast.error(error.message);
        return;
      }
      groupId = data.id;
    }

    // Sync options: delete all existing then bulk-insert current list
    await db.from("addon_options").delete().eq("addon_group_id", groupId);
    const validOptions = editGroup.options.filter((o) => !o._deleted && o.name.trim());
    if (validOptions.length > 0) {
      const { error: optErr } = await db.from("addon_options").insert(
        validOptions.map((o) => ({
          addon_group_id: groupId,
          name: o.name.trim(),
          price: Number(o.price),
        })),
      );
      if (optErr) {
        toast.error(`Options: ${optErr.message}`);
        return;
      }
    }

    toast.success(t("saved"));
    setEditGroup(null);
    load();
  };

  const delGroup = async (g: AddonGroup) => {
    if (!confirm(`Delete "${g.name}" and all its options?`)) return;
    const { error } = await db.from("addon_groups").delete().eq("id", g.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    load();
  };

  const setOpt = (idx: number, patch: Partial<AddonOption>) =>
    setEditGroup((prev) =>
      prev
        ? {
            ...prev,
            options: prev.options.map((o, i) => (i === idx ? { ...o, ...patch } : o)),
          }
        : prev,
    );

  const addOpt = () =>
    setEditGroup((prev) =>
      prev ? { ...prev, options: [...prev.options, { name: "", price: 0 }] } : prev,
    );

  const removeOpt = (idx: number) =>
    setEditGroup((prev) => {
      if (!prev) return prev;
      const opt = prev.options[idx];
      if (opt.id) {
        // existing row — mark deleted
        return {
          ...prev,
          options: prev.options.map((o, i) => (i === idx ? { ...o, _deleted: true } : o)),
        };
      }
      return { ...prev, options: prev.options.filter((_, i) => i !== idx) };
    });

  const visibleOpts = editGroup?.options.filter((o) => !o._deleted) ?? [];

  const q = search.trim().toLowerCase();
  const filtered = q
    ? groups.filter((g) =>
        [g.name, g.kitchen_name ?? "", ...g.addon_options.map((o) => o.name)].some((v) =>
          v.toLowerCase().includes(q),
        ),
      )
    : groups;

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Button onClick={openAdd}>
          <Plus className="h-4 w-4 mr-1" />
          {t("add_group")}
        </Button>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("set_search_addons")}
            className="pl-8"
          />
        </div>
      </div>
      <div className="grid gap-2">
        {filtered.map((g) => (
          <Card key={g.id}>
            <CardContent className="py-3 flex items-center gap-4">
              <div className="flex-1 min-w-0">
                <div className="font-medium">{g.name}</div>
                {g.kitchen_name && (
                  <div className="text-xs text-muted-foreground">Kitchen: {g.kitchen_name}</div>
                )}
                <div className="text-xs text-muted-foreground mt-0.5">
                  {g.addon_options.length} {t("addon_options")}:&nbsp;
                  {g.addon_options
                    .slice(0, 4)
                    .map((o) => o.name)
                    .join(", ")}
                  {g.addon_options.length > 4 ? "…" : ""}
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => openEdit(g)}>
                {t("edit")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => delGroup(g)}>
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </CardContent>
          </Card>
        ))}
        {filtered.length === 0 && groups.length > 0 && (
          <p className="text-sm text-muted-foreground">{t("set_no_search_results")}</p>
        )}
        {groups.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("no_addon_groups")}</p>
        )}
      </div>

      <Dialog open={!!editGroup} onOpenChange={(o) => !o && setEditGroup(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editGroup?.id ? t("edit") : t("add_group")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>{t("addon_group_name")} *</Label>
              <Input
                value={editGroup?.name ?? ""}
                onChange={(e) => setEditGroup((p) => (p ? { ...p, name: e.target.value } : p))}
              />
            </div>
            <div>
              <Label>{t("addon_kitchen_name")}</Label>
              <Input
                value={editGroup?.kitchen_name ?? ""}
                placeholder="e.g. ไม่เผ็ด / No spice"
                onChange={(e) =>
                  setEditGroup((p) => (p ? { ...p, kitchen_name: e.target.value } : p))
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              {(["min_select", "max_select"] as const).map((field) => (
                <div key={field}>
                  <Label>
                    {field === "min_select"
                      ? L("ต้องเลือกขั้นต่ำ (0 = ไม่บังคับ)", "Minimum choices (0 = optional)")
                      : L("เลือกได้สูงสุด", "Maximum choices")}
                  </Label>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={field === "min_select" ? 0 : 1}
                    value={editGroup?.[field] ?? 0}
                    onChange={(e) =>
                      setEditGroup((p) => (p ? { ...p, [field]: Number(e.target.value) } : p))
                    }
                  />
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <Label>{t("addon_options")}</Label>
              {visibleOpts.map((opt, idx) => {
                // map visible idx back to real idx
                const realIdx = editGroup!.options.indexOf(opt);
                return (
                  <div key={realIdx} className="flex items-center gap-2">
                    <Input
                      value={opt.name}
                      onChange={(e) => setOpt(realIdx, { name: e.target.value })}
                      placeholder={t("option_name")}
                      className="flex-1 h-8 text-sm"
                    />
                    <span className="text-sm text-muted-foreground shrink-0">฿</span>
                    <KeypadInput
                      value={opt.price}
                      onChange={(n) => setOpt(realIdx, { price: n })}
                      title={t("lbl_price")}
                      display={(n) => String(n)}
                      decimal
                      className="w-24 h-8 text-sm"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      onClick={() => removeOpt(realIdx)}
                    >
                      <Trash2 className="h-3 w-3 text-destructive" />
                    </Button>
                  </div>
                );
              })}
              <Button variant="outline" size="sm" onClick={addOpt} className="mt-1">
                <Plus className="h-3 w-3 mr-1" />
                {t("add_option")}
              </Button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditGroup(null)}>
              {t("cancel")}
            </Button>
            <Button onClick={saveGroup}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Add-ons section inside the menu edit dialog ───────────────────────────────
function AddonsSection({
  allGroups,
  linkedIds,
  onChange,
}: {
  allGroups: AddonGroup[];
  linkedIds: Set<string>;
  onChange: (ids: Set<string>) => void;
}) {
  const { t } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");

  if (allGroups.length === 0)
    return <p className="text-xs text-muted-foreground">{t("no_addon_groups")}</p>;

  const setLinked = (id: string, linked: boolean) => {
    const next = new Set(linkedIds);
    linked ? next.add(id) : next.delete(id);
    onChange(next);
  };

  const linkedGroups = allGroups.filter((group) => linkedIds.has(group.id));
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const availableGroups = allGroups.filter((group) => {
    if (linkedIds.has(group.id)) return false;
    if (!normalizedSearch) return true;
    return [group.name, group.kitchen_name, ...group.addon_options.map((option) => option.name)]
      .filter(Boolean)
      .some((value) => value!.toLocaleLowerCase().includes(normalizedSearch));
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">
          {linkedGroups.length} {linkedGroups.length === 1 ? "group" : "groups"}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" />
          Add options
        </Button>
      </div>

      {linkedGroups.length === 0 ? (
        <div className="border-y py-5 text-center text-sm text-muted-foreground">
          No add-on groups linked
        </div>
      ) : (
        <div className="divide-y border-y">
          {linkedGroups.map((group) => (
            <div key={group.id} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold leading-tight">{group.name}</div>
                {group.kitchen_name && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    Kitchen: {group.kitchen_name}
                  </div>
                )}
                <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {group.addon_options
                    .map((option) => `${option.name} ฿${Number(option.price).toFixed(0)}`)
                    .join(" · ")}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                aria-label={`Remove ${group.name}`}
                onClick={() => setLinked(group.id, false)}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={pickerOpen}
        onOpenChange={(open) => {
          setPickerOpen(open);
          if (!open) setSearch("");
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Add options</DialogTitle>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search add-on groups"
              className="pl-9"
            />
          </div>
          <div className="max-h-[50vh] divide-y overflow-y-auto border-y">
            {availableGroups.length === 0 ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                {normalizedSearch
                  ? "No matching add-on groups"
                  : "All add-on groups are already linked"}
              </div>
            ) : (
              availableGroups.map((group) => (
                <div key={group.id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{group.name}</div>
                    {group.kitchen_name && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        Kitchen: {group.kitchen_name}
                      </div>
                    )}
                    <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {group.addon_options.map((option) => option.name).join(" · ")}
                    </div>
                  </div>
                  <Button type="button" size="sm" onClick={() => setLinked(group.id, true)}>
                    <Plus className="mr-1 h-4 w-4" />
                    Add
                  </Button>
                </div>
              ))
            )}
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setPickerOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── MenuTab ───────────────────────────────────────────────────────────────────
function MenuTab() {
  const { t, lang } = useI18n();
  const { staff } = useAuth();
  const [menus, setMenus] = useState<Menu[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [edit, setEdit] = useState<Partial<Menu> | null>(null);
  // Ingredient rows being edited for the current menu item
  const [editIngRows, setEditIngRows] = useState<MenuIngredientRow[]>([]);
  // All addon groups (for the AddonsSection picker)
  const [allAddonGroups, setAllAddonGroups] = useState<AddonGroup[]>([]);
  // IDs of addon groups currently linked to the menu item being edited
  const [linkedAddonIds, setLinkedAddonIds] = useState<Set<string>>(new Set());
  const [setComposition, setSetComposition] = useState<SetCompositionRow[]>([]);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [availabilityFilter, setAvailabilityFilter] = useState("all");
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [managerPinOpen, setManagerPinOpen] = useState(false);
  const [emergencyPrice, setEmergencyPrice] = useState(0);
  const [emergencyReason, setEmergencyReason] = useState("");
  const [emergencySaving, setEmergencySaving] = useState(false);

  const db = supabase as any;

  const load = async () => {
    const { data: m } = await supabase.from("menus").select("*").order("sort");
    const { data: c } = await supabase.from("categories").select("*").order("sort");
    const { data: ag } = await db.from("addon_groups").select("*, addon_options(*)").order("name");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setMenus((m ?? []) as any as Menu[]);
    setCats((c ?? []) as Category[]);
    setAllAddonGroups((ag ?? []) as AddonGroup[]);
  };
  useEffect(() => {
    load();
  }, []);

  // When opening edit for an existing menu item, load its ingredients + linked addons
  const openEdit = async (m: Partial<Menu>) => {
    setEdit(m);
    setSetComposition([]);
    if (!m.id) {
      setEditIngRows([]);
      setLinkedAddonIds(new Set());
      return;
    }
    // Manager-linked menus use Manager's recipe-derived food cost as the only
    // source of truth. Legacy POS recipe rows must never overwrite that value.
    if (m.manager_menu_id) {
      setEditIngRows([]);
    } else {
      const { data: ingData } = await db
        .from("menu_ingredients")
        .select(
          "id, ingredient_id, quantity, ingredients(id, name_thai, name_english, unit, cost_per_unit)",
        )
        .eq("menu_id", m.id);
      const rows: MenuIngredientRow[] = (ingData ?? []).map((row: any) => ({
        id: row.id,
        ingredient_id: row.ingredient_id,
        quantity: row.quantity,
        name_thai: row.ingredients?.name_thai ?? "",
        name_english: row.ingredients?.name_english ?? null,
        unit: row.ingredients?.unit ?? "",
        cost_per_unit: row.ingredients?.cost_per_unit ?? 0,
      }));
      setEditIngRows(rows);
    }
    // Load linked addon groups
    const { data: addonData } = await db
      .from("menu_addons")
      .select("group_id")
      .eq("menu_id", m.id);
    setLinkedAddonIds(new Set((addonData ?? []).map((r: any) => r.group_id)));

    if (m.is_set) {
      const { data: setLinks } = await db
        .from("menu_set_items")
        .select("child_menu_id,quantity,group_key,group_name,min_select,max_select,sort_order")
        .eq("set_menu_id", m.id)
        .order("sort_order");
      const childIds = [...new Set(((setLinks ?? []) as any[]).map((row) => row.child_menu_id))];
      const { data: children } =
        childIds.length > 0
          ? await db.from("menus").select("id,name_th,name_en,cost").in("id", childIds)
          : { data: [] };
      const childById = new Map(((children ?? []) as any[]).map((child) => [child.id, child]));
      setSetComposition(
        ((setLinks ?? []) as any[]).flatMap((row) => {
          const child = childById.get(row.child_menu_id);
          return child ? [{ ...row, child }] : [];
        }),
      );
    }
  };

  // Compute auto-derived cost from visible ingredient rows
  const derivedCost = editIngRows
    .filter((r) => !r._deleted)
    .reduce((s, r) => s + r.quantity * r.cost_per_unit, 0);

  // Keep edit.cost in sync whenever ingredient rows change
  useEffect(() => {
    if (edit && editIngRows.some((row) => !row._deleted)) {
      setEdit((prev) => (prev ? { ...prev, cost: parseFloat(derivedCost.toFixed(2)) } : prev));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [derivedCost]);

  const save = async () => {
    if (!edit) return;
    const payload = {
      name_th: edit.name_th ?? "",
      name_en: edit.name_en ?? "",
      name_my: edit.name_my ?? "",
      price: Number(edit.price ?? 0),
      cost: Number(edit.cost ?? 0),
      category_id: edit.category_id ?? null,
      available: edit.available ?? true,
      available_qr: edit.available_qr ?? true,
      image_url: edit.image_url?.trim() || null,
    };
    let menuId = edit.id;
    if (menuId) {
      // Manager-linked catalog fields remain owned by Manager, but POS-only
      // relations such as add-ons must be saved against the existing linked
      // row. Creating a new row here produced an unlinked duplicate every time
      // an operator added an add-on to a Manager menu.
      if (!edit.manager_menu_id) {
        const { error } = await db.from("menus").update(payload).eq("id", menuId).select("id").single();
        if (error) { toast.error(`Menu was not saved: ${error.message}`); return; }
      } else {
        // Availability is owned by the shop. Catalog-owned name, price, image,
        // recipe and category fields remain read-only on the POS.
        const { error } = await db
          .from("menus")
          .update({
            available: payload.available,
            available_qr: payload.available_qr,
          })
          .eq("id", menuId).select("id").single();
        if (error) { toast.error(`Availability was not changed: ${error.message}`); return; }
      }
    } else {
      const { data: inserted } = await db.from("menus").insert(payload).select("id").single();
      menuId = inserted?.id;
    }

    if (menuId) {
      updateCachedMenuAvailability(menuId, payload.available);
      void refreshPosCatalog(true).catch(() => toast.warning("Menu saved. Refresh the POS when connected to load the latest menu."));
    }

    // Save ingredient rows
    if (menuId) {
      for (const row of editIngRows) {
        if (row._deleted && row.id) {
          await db.from("menu_ingredients").delete().eq("id", row.id);
        } else if (!row._deleted) {
          if (row.id) {
            await db.from("menu_ingredients").update({ quantity: row.quantity }).eq("id", row.id);
          } else {
            await db.from("menu_ingredients").insert({
              menu_id: menuId,
              ingredient_id: row.ingredient_id,
              quantity: row.quantity,
            });
          }
        }
      }
      // Sync menu_addons.
      await db.from("menu_addons").delete().eq("menu_id", menuId);
      for (const groupId of linkedAddonIds) {
        await db.from("menu_addons").insert({ menu_id: menuId, group_id: groupId });
      }
    }

    setEdit(null);
    setEditIngRows([]);
    setLinkedAddonIds(new Set());
    await load();
    toast.success(t("saved"));
  };

  const closeEdit = () => {
    setEdit(null);
    setEditIngRows([]);
    setLinkedAddonIds(new Set());
    setSetComposition([]);
  };

  const openEmergencyPrice = () => {
    setEmergencyPrice(Number(edit?.price ?? 0));
    setEmergencyReason("");
    setEmergencyOpen(true);
  };

  const requestEmergencyPriceApproval = () => {
    if (!edit?.id || !edit.manager_menu_id) return;
    if (!staff) {
      toast.error("A staff PIN session is required");
      return;
    }
    if (!Number.isFinite(emergencyPrice) || emergencyPrice < 0) {
      toast.error("Enter a valid price");
      return;
    }
    if (Number(emergencyPrice.toFixed(2)) === Number(Number(edit.price ?? 0).toFixed(2))) {
      toast.error("The new price is unchanged");
      return;
    }
    if (emergencyReason.trim().length < 3) {
      toast.error("Enter a reason for the price change");
      return;
    }
    setEmergencyOpen(false);
    setManagerPinOpen(true);
  };

  const syncEmergencyPrice = async (managerPin: string) => {
    if (!edit?.id || !edit.manager_menu_id || !staff) return;
    setEmergencySaving(true);
    try {
      const requestId = crypto.randomUUID();
      const { data, error } = await supabase.functions.invoke("emergency-menu-price", {
        body: {
          requestId,
          menuId: edit.id,
          newPrice: Number(emergencyPrice.toFixed(2)),
          reason: emergencyReason.trim(),
          requestedBy: staff.id,
          managerPin,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const syncedPrice = Number(data?.newPrice ?? emergencyPrice);
      setEdit((current) => current ? { ...current, price: syncedPrice } : current);
      await load();
      toast.success(`Price updated in POS and Manager: ฿${syncedPrice.toFixed(2)}`);
      setEmergencyReason("");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`Price was not changed: ${message}`);
    } finally {
      setEmergencySaving(false);
    }
  };

  const setGroups = [
    ...new Map(
      setComposition.map((row) => [
        row.group_key,
        {
          key: row.group_key,
          name: row.group_name,
          min: Number(row.min_select ?? 0),
          max: Number(row.max_select ?? 1),
          sort: Number(row.sort_order ?? 0),
          rows: setComposition.filter((item) => item.group_key === row.group_key),
        },
      ]),
    ).values(),
  ].sort((a, b) => a.sort - b.sort);
  const setCostRange = setGroups.reduce(
    (range, group) => {
      const costs = group.rows
        .map((row) => Number(row.child.cost ?? 0) * Math.max(1, Number(row.quantity) || 1))
        .sort((a, b) => a - b);
      return {
        min: range.min + costs.slice(0, group.min).reduce((sum, cost) => sum + cost, 0),
        max: range.max + costs.slice(-group.max).reduce((sum, cost) => sum + cost, 0),
      };
    },
    { min: 0, max: 0 },
  );

  const toggleAvail = async (m: Menu) => {
    const nextAvailable = !m.available;
    const { error } = await supabase
      .from("menus")
      .update({ available: nextAvailable })
      .eq("id", m.id).select("id").single();
    if (error) {
      toast.error(`Availability was not changed: ${error.message}`);
      return;
    }
    updateCachedMenuAvailability(m.id, nextAvailable);
    void refreshPosCatalog(true).catch(() => toast.warning("Sale status saved. Refresh the POS when connected to load the latest menu."));
    await load();
    toast.success(nextAvailable ? "Menu is back on sale" : "Menu is stopped until staff turns it on");
  };

  const del = async (m: Menu) => {
    if (!confirm("Delete?")) return;
    await supabase.from("menus").delete().eq("id", m.id);
    load();
  };

  const categoryById = new Map(cats.map((category) => [category.id, category]));
  const categoryRank = (category: Category | null | undefined) =>
    category ? (category.sort ?? 0) : Number.MAX_SAFE_INTEGER;
  const categoryLabel = (category: Category | null | undefined) => {
    if (!category) return lang === "th" ? "ไม่มีหมวดหมู่" : "Uncategorized";
    return lang === "th"
      ? category.name_th || category.name_en
      : category.name_en || category.name_th;
  };

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const orderedCategories = [...cats].sort(
    (a, b) => categoryRank(a) - categoryRank(b) || a.name_th.localeCompare(b.name_th, "th"),
  );
  const saleMenus = menus.filter((menu) => !menu.is_set_child);
  const availabilityCounts = {
    all: saleMenus.length,
    available: saleMenus.filter((menu) => menu.available).length,
    unavailable: saleMenus.filter((menu) => !menu.available).length,
    components: menus.filter((menu) => menu.is_set_child).length,
  };
  const availabilityLabels =
    lang === "th"
      ? {
          all: "เมนูทั้งหมด",
          available: "กำลังขาย",
          unavailable: "หยุดขาย",
          components: "รายการในชุด",
        }
      : {
          all: "All menus",
          available: "On sale",
          unavailable: "Stopped",
          components: "Set components",
        };
  const filteredMenus = menus
    .filter((menu) => {
      const matchesQuery =
        !normalizedQuery ||
        [menu.name_th, menu.name_en, menu.name_my].some((value) =>
          value?.toLocaleLowerCase().includes(normalizedQuery),
        );
      const matchesCategory = categoryFilter === "all" || menu.category_id === categoryFilter;
      const matchesAvailability =
        availabilityFilter === "components"
          ? Boolean(menu.is_set_child)
          : !menu.is_set_child &&
            (availabilityFilter === "all" ||
              (availabilityFilter === "available" ? menu.available : !menu.available));
      return matchesQuery && matchesCategory && matchesAvailability;
    })
    .sort((a, b) => {
      const categoryA = a.category_id ? categoryById.get(a.category_id) : null;
      const categoryB = b.category_id ? categoryById.get(b.category_id) : null;
      return (
        categoryRank(categoryA) - categoryRank(categoryB) ||
        (a.sort ?? 0) - (b.sort ?? 0) ||
        a.name_th.localeCompare(b.name_th, "th") ||
        a.id.localeCompare(b.id)
      );
    });

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search Thai, English, or Burmese"
            className="pl-9"
          />
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-full xl:w-64">
            <SelectValue placeholder="All categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {orderedCategories.map((category) => (
              <SelectItem key={category.id} value={category.id}>
                {categoryLabel(category)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button onClick={() => openEdit({ available: true })}>
          <Plus className="h-4 w-4 mr-1" />
          {t("add")}
        </Button>
      </div>

      <div
        className="grid grid-cols-2 gap-2 lg:grid-cols-4"
        role="group"
        aria-label="Menu availability"
      >
        {(["all", "available", "unavailable", "components"] as const).map((status) => {
          const active = availabilityFilter === status;
          return (
            <Button
              key={status}
              type="button"
              variant={active ? "default" : "outline"}
              className="h-auto min-h-12 justify-between gap-3 px-4 py-2"
              aria-pressed={active}
              onClick={() => setAvailabilityFilter(status)}
            >
              <span className="truncate">{availabilityLabels[status]}</span>
              <span
                className={`tabular-nums ${active ? "text-primary-foreground/80" : "text-muted-foreground"}`}
              >
                {availabilityCounts[status]}
              </span>
            </Button>
          );
        })}
      </div>

      <div className="overflow-x-auto rounded-md border bg-background">
        <div className="grid min-w-[900px] grid-cols-[56px_minmax(240px,1fr)_180px_110px_110px_70px_40px] items-center gap-3 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
          <span>Image</span>
          <span>Menu</span>
          <span>Category</span>
          <span className="text-right">Price</span>
          <span className="text-right">Food cost</span>
          <span className="text-center">Sale</span>
          <span />
        </div>
        {filteredMenus.map((m, index) => {
          const category = m.category_id ? categoryById.get(m.category_id) : null;
          const previousMenu = filteredMenus[index - 1];
          const startsCategory =
            categoryFilter === "all" &&
            (!previousMenu || previousMenu.category_id !== m.category_id);
          return (
            <div key={m.id} className="contents">
              {startsCategory && (
                <div className="min-w-[900px] border-b border-t bg-muted/70 px-4 py-2 text-sm font-semibold first:border-t-0">
                  {categoryLabel(category)}
                </div>
              )}
              <button
                type="button"
                onClick={() => openEdit(m)}
                className="grid w-full min-w-[900px] grid-cols-[56px_minmax(240px,1fr)_180px_110px_110px_70px_40px] items-center gap-3 border-b px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
                <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded border bg-muted">
                  {m.image_url ? (
                    <img src={m.image_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <ImageIcon className="h-5 w-5 text-muted-foreground" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{m.name_th}</span>
                    {m.manager_menu_id && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                        <Link2 className="h-3 w-3" />
                        Manager
                      </span>
                    )}
                    {m.is_set && (
                      <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                        SET
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {m.name_en || "English name missing"}
                  </div>
                  <div className="truncate text-xs text-muted-foreground font-burmese">
                    {m.name_my || "Burmese kitchen name missing"}
                  </div>
                </div>
                <div className="truncate text-sm text-muted-foreground">
                  {categoryLabel(category)}
                </div>
                <div className="text-right font-semibold">฿{Number(m.price).toFixed(2)}</div>
                <div className="text-right">
                  <div className="font-medium">
                    {m.is_set ? "By selection" : `฿${Number(m.cost ?? 0).toFixed(2)}`}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {m.is_set
                      ? "Calculated at order"
                      : Number(m.price) > 0
                        ? `${((Number(m.cost ?? 0) / Number(m.price)) * 100).toFixed(1)}%`
                        : "—"}
                  </div>
                </div>
                <div className="flex justify-center" onClick={(event) => event.stopPropagation()}>
                  <Switch checked={m.available} onCheckedChange={() => toggleAvail(m)} />
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
          );
        })}
        {filteredMenus.length === 0 && (
          <div className="px-4 py-12 text-center text-sm text-muted-foreground">
            No menus match these filters.
          </div>
        )}
      </div>

      <Dialog open={!!edit} onOpenChange={(o) => !o && closeEdit()}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "Menu details" : "Add menu"}</DialogTitle>
            {edit?.manager_menu_id && (
              <div className="flex items-center gap-2 text-sm text-sky-700">
                <Link2 className="h-4 w-4" />
                Linked to Manager · names, category and price come from Manager; POS availability
                stays under staff control until changed here
              </div>
            )}
          </DialogHeader>
          <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
            <div className="space-y-3">
              <div className="aspect-square overflow-hidden rounded-md border bg-muted">
                {edit?.image_url ? (
                  <img src={edit.image_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center">
                    <ImageIcon className="h-12 w-12 text-muted-foreground" />
                  </div>
                )}
              </div>
              <div>
                <Label>Image URL</Label>
                <Input
                  disabled={!!edit?.manager_menu_id}
                  value={edit?.image_url ?? ""}
                  onChange={(e) => setEdit({ ...edit, image_url: e.target.value })}
                  placeholder="https://…"
                />
              </div>
              <div className="rounded-md border p-3">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <ChefHat className="h-4 w-4" />
                  Kitchen display
                </div>
                <div className="text-sm font-burmese">
                  {edit?.name_my || "Burmese kitchen name missing"}
                </div>
              </div>
            </div>
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <Label>{t("name_th")}</Label>
                  <Input
                    disabled={!!edit?.manager_menu_id}
                    value={edit?.name_th ?? ""}
                    onChange={(e) => setEdit({ ...edit, name_th: e.target.value })}
                  />
                </div>
                <div>
                  <Label>{t("name_en")}</Label>
                  <Input
                    disabled={!!edit?.manager_menu_id}
                    value={edit?.name_en ?? ""}
                    onChange={(e) => setEdit({ ...edit, name_en: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label>{t("name_my")} · kitchen</Label>
                <Input
                  disabled={!!edit?.manager_menu_id}
                  className="font-burmese"
                  value={edit?.name_my ?? ""}
                  onChange={(e) => setEdit({ ...edit, name_my: e.target.value })}
                />
              </div>
              <div>
                <Label>{t("category")}</Label>
                <Select
                  disabled={!!edit?.manager_menu_id}
                  value={edit?.category_id ?? ""}
                  onValueChange={(v) => setEdit({ ...edit, category_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {cats.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name_th} / {c.name_en}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("price")} (฿)</Label>
                  {edit?.manager_menu_id ? (
                    <div className="flex h-11 w-full items-center justify-end rounded-md border bg-muted/40 px-3 text-lg font-semibold tabular-nums">
                      ฿{Number(edit.price ?? 0).toFixed(2)}
                    </div>
                  ) : (
                    <KeypadInput
                      value={edit?.price ?? 0}
                      onChange={(n) => setEdit({ ...edit, price: n })}
                      title={t("price")}
                      decimal
                    />
                  )}
                </div>
                <div>
                  <Label>{t("lbl_cost")} (฿)</Label>
                  {edit?.is_set ? (
                    <div className="flex h-11 w-full items-center justify-end rounded-md border bg-muted/40 px-3 text-sm font-semibold">
                      Calculated by selection
                    </div>
                  ) : edit?.manager_menu_id ? (
                    <div className="flex h-11 w-full items-center justify-end rounded-md border bg-muted/40 px-3 text-lg font-semibold tabular-nums">
                      ฿{Number(edit.cost ?? 0).toFixed(2)}
                    </div>
                  ) : (
                    <KeypadInput
                      value={edit?.cost ?? 0}
                      onChange={(n) => setEdit({ ...edit, cost: n })}
                      title={t("lbl_cost")}
                      decimal
                    />
                  )}
                </div>
              </div>
              {!edit?.is_set && (
                <MarginIndicator price={Number(edit?.price ?? 0)} cost={Number(edit?.cost ?? 0)} />
              )}
              {edit?.manager_menu_id && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
                  <div className="text-sm font-semibold text-amber-900">Emergency price change</div>
                  <p className="mt-1 text-xs text-amber-800">
                    Requires a Manager or Admin PIN. The new selling price is saved to both POS and
                    Manager with a permanent audit record.
                  </p>
                  <Button type="button" variant="outline" className="mt-3" onClick={openEmergencyPrice}>
                    Change price with approval
                  </Button>
                </div>
              )}
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <div className="text-sm font-medium">Staff POS sale</div>
                  <div className="text-xs text-muted-foreground">
                    Shown to staff on this POS
                  </div>
                </div>
                <Switch
                  checked={edit?.available ?? true}
                  onCheckedChange={(v) => setEdit({ ...edit, available: v })}
                />
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <div className="text-sm font-medium">Customer QR menu</div>
                  <div className="text-xs text-muted-foreground">
                    Let customers see and order this item from table QR codes
                  </div>
                </div>
                <Switch
                  checked={edit?.available_qr ?? true}
                  onCheckedChange={(v) => setEdit({ ...edit, available_qr: v })}
                />
              </div>
            </div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {/* ── Ingredients section ── */}
            <div className="border rounded-md p-4 bg-muted/20">
              {edit?.is_set ? (
                <div className="space-y-3">
                  <div>
                    <Label className="text-sm font-semibold">SET composition &amp; food cost</Label>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Food cost is calculated and saved after the customer selects the SET items.
                    </p>
                  </div>
                  {setGroups.map((group) => (
                    <div key={group.key} className="rounded-md border bg-background p-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm font-semibold">{group.name}</span>
                        <span className="text-xs text-muted-foreground">
                          Choose {group.min}
                          {group.max !== group.min ? `–${group.max}` : ""}
                        </span>
                      </div>
                      <div className="mt-2 space-y-1">
                        {group.rows.map((row) => (
                          <div
                            key={row.child_menu_id}
                            className="flex justify-between gap-3 text-sm"
                          >
                            <span>{row.child.name_th}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              ฿
                              {(
                                Number(row.child.cost ?? 0) * Math.max(1, Number(row.quantity) || 1)
                              ).toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800">
                    Estimated food cost after selection:{" "}
                    <strong>
                      ฿{setCostRange.min.toFixed(2)}–฿{setCostRange.max.toFixed(2)}
                    </strong>
                  </div>
                </div>
              ) : edit?.manager_menu_id ? (
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Ingredients &amp; food cost</Label>
                  <p className="text-sm text-muted-foreground">
                    Managed in Manager. The recipe and food cost are calculated there and published
                    to POS.
                  </p>
                  <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800">
                    Manager food cost: <strong>฿{Number(edit.cost ?? 0).toFixed(2)}</strong>
                  </div>
                </div>
              ) : (
                <IngredientsSection
                  menuId={edit?.id}
                  rows={editIngRows}
                  onChange={setEditIngRows}
                />
              )}
            </div>

            {/* ── Add-ons section ── */}
            <div className="border rounded-md p-4 bg-muted/20">
              <Label className="text-sm font-semibold mb-2 block">
                {edit?.is_set ? "Regular add-on groups" : t("linked_addons")}
              </Label>
              {edit?.is_set && (
                <p className="mb-3 text-sm text-muted-foreground">
                  SET choices are shown in the composition panel. This section is only for
                  additional paid options.
                </p>
              )}
              <AddonsSection
                allGroups={allAddonGroups}
                linkedIds={linkedAddonIds}
                onChange={setLinkedAddonIds}
              />
            </div>
          </div>
          <DialogFooter>
            {edit?.id && (
              <Button
                variant="ghost"
                className="mr-auto text-destructive"
                onClick={() => {
                  const current = edit as Menu;
                  closeEdit();
                  void del(current);
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete menu
              </Button>
            )}
            <Button variant="outline" onClick={closeEdit}>
              {t("cancel")}
            </Button>
            <Button onClick={save}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={emergencyOpen} onOpenChange={setEmergencyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Emergency price change</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3">
              <div className="font-semibold">{edit?.name_th}</div>
              <div className="text-sm text-muted-foreground">Current price: ฿{Number(edit?.price ?? 0).toFixed(2)}</div>
            </div>
            <div>
              <Label>New selling price (฿)</Label>
              <KeypadInput value={emergencyPrice} onChange={setEmergencyPrice} title="New selling price" decimal />
            </div>
            <div>
              <Label>Reason</Label>
              <Input value={emergencyReason} onChange={(event) => setEmergencyReason(event.target.value)}
                placeholder="Example: supplier price increased" maxLength={500} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEmergencyOpen(false)}>Cancel</Button>
            <Button onClick={requestEmergencyPriceApproval}>Continue to Manager approval</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ManagerPinDialog open={managerPinOpen} onOpenChange={setManagerPinOpen}
        onApproved={(pin) => void syncEmergencyPrice(pin)} />
      {emergencySaving && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40">
          <div className="rounded-lg bg-background px-6 py-4 font-semibold shadow-xl">Updating POS and Manager…</div>
        </div>
      )}
    </div>
  );
}

function StaffTab() {
  const { t } = useI18n();
  const [list, setList] = useState<Staff[]>([]);
  const [archived, setArchived] = useState<Staff[]>([]);
  const [add, setAdd] = useState(false);
  const [name, setName] = useState("");
  const [position, setPosition] = useState<StaffPosition>("staff");
  const [pin, setPin] = useState("");
  const [adminPin, setAdminPin] = useState("");
  const [pinStaff, setPinStaff] = useState<Staff | null>(null);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinChangeAdminPin, setPinChangeAdminPin] = useState("");
  const [changingPin, setChangingPin] = useState(false);
  const [positionStaff, setPositionStaff] = useState<Staff | null>(null);
  const [editPosition, setEditPosition] = useState<StaffPosition>("staff");
  const [positionAdminPin, setPositionAdminPin] = useState("");
  const [changingPosition, setChangingPosition] = useState(false);

  const load = async () => {
    const mapRows = (rows: any[] | null) =>
      (rows ?? []).map((person: any) => ({ ...person, position: person.job_position })) as Staff[];
    const [{ data }, { data: archivedData }] = await Promise.all([
      (supabase as any).rpc("list_staff_profiles"),
      (supabase as any).rpc("list_archived_staff_profiles"),
    ]);
    setList(mapRows(data));
    setArchived(mapRows(archivedData));
  };
  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    if (!name || pin.length < 4) {
      toast.error(t("set_name_pin_required"));
      return;
    }
    if (adminPin.length < 4) {
      toast.error("Admin PIN required");
      return;
    }
    const { error } = await (supabase as any).rpc("create_staff_profile", {
      _name: name,
      _position: position,
      _pin: pin,
      _admin_pin: adminPin,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    setAdd(false);
    setName("");
    setPin("");
    setAdminPin("");
    setPosition("staff");
    load();
  };

  // Resigned staff are archived (deactivated), not deleted: they leave the staff
  // list but every past order/bill/void keeps its reference and their name.
  const archive = async (s: Staff) => {
    if (!confirm(`Archive ${s.name}? They leave the staff list, and all past records are kept.`)) return;
    const ap = window.prompt("Admin PIN") ?? "";
    if (ap.length < 4) {
      toast.error("Admin PIN required");
      return;
    }
    const { error } = await (supabase as any).rpc("set_staff_active", { _id: s.id, _active: false, _admin_pin: ap });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`${s.name} archived`);
    load();
  };

  const restore = async (s: Staff) => {
    const ap = window.prompt("Admin PIN") ?? "";
    if (ap.length < 4) {
      toast.error("Admin PIN required");
      return;
    }
    const { error } = await (supabase as any).rpc("set_staff_active", { _id: s.id, _active: true, _admin_pin: ap });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`${s.name} reactivated`);
    load();
  };

  // Permanent delete, only offered for already-archived staff. Past records stay
  // (their staff link becomes blank); blocked if the person still owns a staff tab.
  const destroy = async (s: Staff) => {
    if (!confirm(`Permanently delete ${s.name}? This cannot be undone. Past records are kept but will no longer show their name.`)) return;
    const ap = window.prompt("Admin PIN") ?? "";
    if (ap.length < 4) {
      toast.error("Admin PIN required");
      return;
    }
    const { error } = await supabase.rpc("delete_staff", { _id: s.id, _admin_pin: ap });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`${s.name} deleted`);
    load();
  };

  const closePinChange = () => {
    setPinStaff(null);
    setNewPin("");
    setConfirmPin("");
    setPinChangeAdminPin("");
  };

  const changePin = async () => {
    if (!pinStaff) return;
    if (newPin.length < 4 || newPin.length > 6) {
      toast.error("New PIN must be 4–6 digits");
      return;
    }
    if (newPin !== confirmPin) {
      toast.error("New PINs do not match");
      return;
    }
    if (pinChangeAdminPin.length < 4) {
      toast.error("Admin PIN required");
      return;
    }

    setChangingPin(true);
    const { error } = await supabase.rpc("set_staff_pin", {
      _staff_id: pinStaff.id,
      _pin: newPin,
      _admin_pin: pinChangeAdminPin,
    });
    setChangingPin(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`${pinStaff.name} PIN updated`);
    closePinChange();
  };

  const closePositionChange = () => {
    setPositionStaff(null);
    setEditPosition("staff");
    setPositionAdminPin("");
  };

  const changePosition = async () => {
    if (!positionStaff) return;
    if (positionAdminPin.length < 4) {
      toast.error("Admin PIN required");
      return;
    }
    setChangingPosition(true);
    const { error } = await (supabase as any).rpc("set_staff_position", {
      _staff_id: positionStaff.id,
      _position: editPosition,
      _admin_pin: positionAdminPin,
    });
    setChangingPosition(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`${positionStaff.name} position updated`);
    closePositionChange();
    void load();
  };

  const byName = (a: Staff, b: Staff) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  const management = list
    .filter((person) => person.position !== "staff")
    .sort((a, b) => {
      const positions = STAFF_POSITIONS.map((item) => item.value);
      return positions.indexOf(a.position) - positions.indexOf(b.position) || byName(a, b);
    });
  const employees = list.filter((person) => person.position === "staff").sort(byName);

  const staffCard = (person: Staff) => (
    <Card key={person.id}>
      <CardContent className="py-3 flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <div className="font-medium">{person.name}</div>
          <div className="text-xs text-muted-foreground">
            {staffPositionLabel(person.position)}
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => {
          setPositionStaff(person);
          setEditPosition(person.position);
        }}>
          Change position
        </Button>
        <Button variant="outline" size="sm" onClick={() => setPinStaff(person)}>
          <KeyRound className="mr-2 h-4 w-4" />
          Change PIN
        </Button>
        <Button variant="ghost" size="sm" title="Archive (remove from list, keep history)" onClick={() => archive(person)}>
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>
      </CardContent>
    </Card>
  );

  const archivedCard = (person: Staff) => (
    <Card key={person.id}>
      <CardContent className="py-3 flex flex-wrap items-center gap-3 opacity-75">
        <div className="flex-1">
          <div className="font-medium">{person.name}</div>
          <div className="text-xs text-muted-foreground">
            {staffPositionLabel(person.position)} · inactive
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => restore(person)}>
          Reactivate
        </Button>
        <Button variant="ghost" size="sm" title="Delete permanently" onClick={() => destroy(person)}>
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>
      </CardContent>
    </Card>
  );

  return (
    <div className="mt-4 space-y-3">
      <Button onClick={() => setAdd(true)}>
        <Plus className="h-4 w-4 mr-1" />
        {t("add")}
      </Button>
      <section className="space-y-2">
        <div className="flex items-center gap-2 border-b pb-2">
          <h3 className="font-semibold">Management</h3>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{management.length}</span>
        </div>
        <div className="grid gap-2">{management.map(staffCard)}</div>
      </section>
      <section className="space-y-2 pt-2">
        <div className="flex items-center gap-2 border-b pb-2">
          <h3 className="font-semibold">{t("staff")}</h3>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{employees.length}</span>
        </div>
        <div className="grid gap-2">{employees.map(staffCard)}</div>
      </section>
      {archived.length > 0 && (
        <section className="space-y-2 pt-2">
          <div className="flex items-center gap-2 border-b pb-2">
            <h3 className="font-semibold text-muted-foreground">Inactive / Resigned</h3>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{archived.length}</span>
          </div>
          <div className="grid gap-2">{archived.map(archivedCard)}</div>
        </section>
      )}
      <Dialog open={add} onOpenChange={setAdd}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("add")} — {t("staff")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("col_name")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <Label>Position</Label>
              <Select value={position} onValueChange={(v) => setPosition(v as StaffPosition)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STAFF_POSITIONS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("pin_label")}</Label>
              <Input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              />
            </div>
            <div>
              <Label>Admin PIN</Label>
              <Input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={adminPin}
                onChange={(e) => setAdminPin(e.target.value.replace(/\D/g, ""))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdd(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={create}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(positionStaff)} onOpenChange={(open) => !open && closePositionChange()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change position — {positionStaff?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Position</Label>
              <Select value={editPosition} onValueChange={(value) => setEditPosition(value as StaffPosition)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STAFF_POSITIONS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Current Admin PIN</Label>
              <Input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={positionAdminPin}
                onChange={(event) => setPositionAdminPin(event.target.value.replace(/\D/g, ""))}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Owner and General Manager receive Admin access. Manager and Assistant Manager receive Manager access. Other positions remain Staff access.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closePositionChange} disabled={changingPosition}>{t("cancel")}</Button>
            <Button onClick={() => void changePosition()} disabled={changingPosition}>
              {changingPosition ? "Saving…" : "Save position"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(pinStaff)} onOpenChange={(open) => !open && closePinChange()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change PIN — {pinStaff?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>New PIN (4–6 digits)</Label>
              <Input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
              />
            </div>
            <div>
              <Label>Confirm new PIN</Label>
              <Input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
              />
            </div>
            <div>
              <Label>Current Admin PIN</Label>
              <Input
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                maxLength={6}
                value={pinChangeAdminPin}
                onChange={(e) => setPinChangeAdminPin(e.target.value.replace(/\D/g, ""))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closePinChange} disabled={changingPin}>
              {t("cancel")}
            </Button>
            <Button onClick={() => void changePin()} disabled={changingPin}>
              {changingPin ? "Saving…" : "Change PIN"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Owner-editable table list: seat capacity, add / rename / delete. Writes go
// through the logged-in admin session (RLS), so no code change needed to adjust.
function TablesTab() {
  const { t } = useI18n();
  type Row = { id: string; code: string; capacity: number; is_test: boolean };
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const { data } = await supabase
      .from("restaurant_tables")
      .select("id,code,capacity,is_test")
      .order("code");
    setRows(
      (
        (data ?? []) as {
          id: string;
          code: string;
          capacity: number | null;
          is_test: boolean | null;
        }[]
      ).map((r) => ({
        id: r.id,
        code: r.code,
        capacity: r.capacity ?? 0,
        is_test: r.is_test ?? false,
      })),
    );
    setLoading(false);
  };
  useEffect(() => {
    void load();
  }, []);

  const setRow = (id: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const saveAll = async () => {
    setSaving(true);
    try {
      for (const r of rows) {
        const code = r.code.trim();
        if (!code) continue;
        const { error } = await supabase
          .from("restaurant_tables")
          .update({ code, capacity: r.capacity })
          .eq("id", r.id);
        if (error) throw error;
      }
      toast.success(t("saved"));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const addTable = async () => {
    const nums = rows.map((r) => {
      const m = /^T(\d+)$/.exec(r.code);
      return m ? Number(m[1]) : 0;
    });
    const next = String(Math.max(0, ...nums) + 1).padStart(2, "0");
    const { error } = await supabase
      .from("restaurant_tables")
      .insert({ code: `T${next}`, capacity: 4 });
    if (error) {
      toast.error(error.message);
      return;
    }
    await load();
  };

  const removeTable = async (r: Row) => {
    if (!window.confirm(`${t("tbl_delete_confirm")} ${r.code}`)) return;
    const { error } = await supabase.from("restaurant_tables").delete().eq("id", r.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    setRows((rs) => rs.filter((x) => x.id !== r.id));
    toast.success(t("saved"));
  };

  if (loading) return null;

  return (
    <div className="space-y-4 mt-4">
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <LayoutGrid className="h-4 w-4" /> {t("set_tables")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-[1fr_7rem_2.5rem] items-center gap-2 px-1 text-xs text-muted-foreground">
            <div>{t("tbl_code")}</div>
            <div className="text-center">{t("tbl_seats")}</div>
            <div />
          </div>
          {rows.map((r) => (
            <div key={r.id} className="grid grid-cols-[1fr_7rem_2.5rem] items-center gap-2">
              <div className="flex items-center gap-2">
                <Input
                  value={r.code}
                  onChange={(e) => setRow(r.id, { code: e.target.value })}
                  className="max-w-32"
                />
                {r.is_test && (
                  <span className="rounded bg-black px-1.5 py-0.5 text-[10px] text-white">
                    {t("tbl_is_test")}
                  </span>
                )}
              </div>
              <KeypadInput
                value={r.capacity}
                onChange={(n) => setRow(r.id, { capacity: Math.max(0, Math.floor(n)) })}
                title={`${t("tbl_seats")} — ${r.code}`}
                display={(n) => String(n)}
              />
              <Button
                variant="ghost"
                size="icon"
                onClick={() => removeTable(r)}
                aria-label="delete"
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))}
          <div className="flex gap-2 pt-2">
            <Button variant="outline" onClick={addTable}>
              <Plus className="mr-1 h-4 w-4" />
              {t("tbl_add")}
            </Button>
            <Button onClick={saveAll} disabled={saving}>
              {saving ? "…" : t("save")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function QrCodesTab() {
  const { t } = useI18n();
  const [tables, setTables] = useState<RTable[]>([]);
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const baseUrl = publicBaseUrl();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { default: QRCode } = await import("qrcode");
        const { data } = await supabase
          .from("restaurant_tables")
          .select("id,code,capacity")
          .order("code");
        const list = (data ?? []) as RTable[];
        if (cancelled) return;
        setTables(list);
        const entries = await Promise.allSettled(
          list.map(async (tbl) => {
            const url = `${baseUrl}/menu/${encodeURIComponent(tbl.code)}`;
            const dataUrl = await QRCode.toDataURL(url, { width: 320, margin: 1 });
            return [tbl.id, dataUrl] as const;
          }),
        );
        if (!cancelled) {
          const resolved = entries
            .filter(
              (r): r is PromiseFulfilledResult<readonly [string, string]> =>
                r.status === "fulfilled",
            )
            .map((r) => r.value);
          setQrs(Object.fromEntries(resolved));
        }
      } catch (e) {
        console.error("QR generation error:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseUrl]);

  const printAll = () => {
    const html = `<html><head><title>QR Codes</title><style>
      body{font-family:sans-serif;margin:0;padding:16px}
      .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:16px}
      .card{border:1px solid #ddd;border-radius:12px;padding:16px;text-align:center;page-break-inside:avoid}
      .code{font-size:32px;font-weight:bold;margin-bottom:8px}
      .url{font-size:11px;color:#666;word-break:break-all;margin-top:8px}
      img{width:100%;max-width:280px;height:auto}
      @media print{.noprint{display:none}}
    </style></head><body>
      <div class="noprint" style="margin-bottom:16px"><button onclick="window.print()">Print</button></div>
      <div class="grid">
        ${tables
          .map(
            (tbl) => `
          <div class="card">
            <div class="code">${t("table")} ${escapeHtml(tbl.code)}</div>
            <img src="${qrs[tbl.id] ?? ""}" alt="QR ${escapeHtml(tbl.code)}" />
            <div class="url">${escapeHtml(baseUrl)}/menu/${escapeHtml(tbl.code)}</div>
            <div style="font-size:12px;color:#666;margin-top:4px">สแกนเพื่อสั่งอาหาร · Scan to order</div>
          </div>
        `,
          )
          .join("")}
      </div>
    </body></html>`;
    const w = window.open("", "_blank");
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  };

  const printOne = (tbl: RTable) => {
    const html = `<html><head><title>QR ${escapeHtml(tbl.code)}</title><style>
      body{font-family:sans-serif;text-align:center;padding:32px}
      .code{font-size:48px;font-weight:bold;margin-bottom:16px}
      img{width:320px;height:320px}
      .url{font-size:12px;color:#666;margin-top:12px;word-break:break-all}
      @media print{.noprint{display:none}}
    </style></head><body>
      <div class="noprint" style="margin-bottom:16px"><button onclick="window.print()">Print</button></div>
      <div class="code">${t("table")} ${escapeHtml(tbl.code)}</div>
      <img src="${qrs[tbl.id] ?? ""}" alt="QR" />
      <div style="font-size:14px;margin-top:16px">สแกนเพื่อสั่งอาหาร<br/>Scan to order</div>
      <div class="url">${escapeHtml(baseUrl)}/menu/${escapeHtml(tbl.code)}</div>
    </body></html>`;
    const w = window.open("", "_blank");
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{t("qr_help")}</p>
        <Button onClick={printAll} variant="outline">
          <Printer className="h-4 w-4 mr-1" />
          {t("print_all")}
        </Button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {tables.map((tbl) => (
          <Card key={tbl.id}>
            <CardContent className="p-4 text-center space-y-2">
              <div className="font-bold text-lg">
                {t("table")} {tbl.code}
              </div>
              {qrs[tbl.id] ? (
                <img
                  src={qrs[tbl.id]}
                  alt={`QR ${tbl.code}`}
                  className="w-full max-w-[180px] mx-auto"
                />
              ) : (
                <div className="aspect-square bg-muted rounded grid place-items-center">
                  <QrCode className="h-8 w-8 text-muted-foreground" />
                </div>
              )}
              <div className="text-[10px] text-muted-foreground break-all">/menu/{tbl.code}</div>
              <Button size="sm" variant="outline" className="w-full" onClick={() => printOne(tbl)}>
                <Printer className="h-3 w-3 mr-1" />
                {t("print")}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ── Sync / Integrations tab ───────────────────────────────────────────────────
const SYNC_KEY = "lm-sync-2f9a7c3e8b14";

function SyncTab() {
  const { t } = useI18n();
  const [counts, setCounts] = useState<null | {
    menus: number;
    categories: number;
    groups: number;
    options: number;
    links: number;
    last: string | null;
  }>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, string>>({});

  const base = publicBaseUrl();
  const today = bkkToday();
  const endpoints = [
    {
      key: "daily",
      title: t("sync_daily"),
      url: `${base}/api/public/daily-summary/${today}?key=${SYNC_KEY}`,
    },
    {
      key: "items",
      title: t("sync_items"),
      url: `${base}/api/public/item-sales/${today}?key=${SYNC_KEY}`,
    },
  ];

  useEffect(() => {
    void (async () => {
      const [m, c, g, o, l] = await Promise.all([
        supabase
          .from("menus")
          .select("updated_at", { count: "exact" })
          .order("updated_at", { ascending: false })
          .limit(1),
        supabase.from("categories").select("id", { count: "exact", head: true }),
        supabase.from("addon_groups").select("id", { count: "exact", head: true }),
        supabase.from("addon_options").select("id", { count: "exact", head: true }),
        supabase.from("menu_addons").select("id", { count: "exact", head: true }),
      ]);
      setCounts({
        menus: m.count ?? 0,
        categories: c.count ?? 0,
        groups: g.count ?? 0,
        options: o.count ?? 0,
        links: l.count ?? 0,
        last: (m.data as { updated_at?: string }[] | null)?.[0]?.updated_at ?? null,
      });
    })();
  }, []);

  const copy = async (k: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(k);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* ignore */
    }
  };
  const test = async (k: string, url: string) => {
    setTesting(k);
    try {
      const d = await (await fetch(url)).json();
      setResult((p) => ({
        ...p,
        [k]: d.error
          ? `⚠️ ${d.error}`
          : !d.has_data
            ? t("sync_no_data_today")
            : k === "items"
              ? `✅ ${d.item_count} · ฿${Math.round(d.total_revenue)}`
              : `✅ ฿${Math.round(d.net_sales)}`,
      }));
    } catch (e) {
      setResult((p) => ({ ...p, [k]: "⚠️ " + String(e) }));
    } finally {
      setTesting(null);
    }
  };

  const Stat = ({ label, v }: { label: string; v: number }) => (
    <div className="rounded-lg border bg-muted/30 px-3 py-2 text-center">
      <div className="text-lg font-bold tabular-nums">{v}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );

  return (
    <div className="space-y-6 mt-4 max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            Manager → POS · {t("sync_catalog")}
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("sync_catalog_help")}</p>
          {counts ? (
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              <Stat label="Menus" v={counts.menus} />
              <Stat label="Categories" v={counts.categories} />
              <Stat label={t("add_ons")} v={counts.groups} />
              <Stat label="Options" v={counts.options} />
              <Stat label="Links" v={counts.links} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">…</p>
          )}
          {counts?.last && (
            <p className="text-xs text-muted-foreground">
              {t("sync_last_update")}: {new Date(counts.last).toLocaleString(undefined, { timeZone: "Asia/Bangkok" })}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">POS → Manager · {t("sync_sales")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <p className="text-sm text-muted-foreground">{t("sync_sales_help")}</p>
          {endpoints.map((e) => (
            <div key={e.key} className="space-y-2">
              <div className="text-sm font-medium">{e.title}</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 min-w-0 text-[11px] bg-muted rounded px-2 py-1.5 break-all">
                  {e.url}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => copy(e.key, e.url)}
                >
                  {copied === e.key ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => test(e.key, e.url)}
                  disabled={testing === e.key}
                >
                  {testing === e.key ? "…" : t("sync_test")}
                </Button>
                {result[e.key] && (
                  <span className="text-sm text-muted-foreground">{result[e.key]}</span>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
