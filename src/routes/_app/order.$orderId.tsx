import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n, pickName } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { thb } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KeypadInput } from "@/components/KeypadInput";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Minus, Trash2, ChefHat, Receipt, ArrowLeft, AlertTriangle, ArrowLeftRight, X, Printer, Eye, Layers, Bell, QrCode, Check, ShoppingBag, Tag, Users } from "lucide-react";
import { SetMenuDialog } from "@/components/SetMenuDialog";
import { SETS, buildSetDef, formatSetKitchenNotes, setConfigCost, type SetConfig, type SetDef, type SetItemRow } from "@/lib/set-menu";
import { preparePayloadForOutbox, printCounter, type CounterPrintPayload } from "@/lib/counter-printer";
import { isFrontCounterCategory } from "@/lib/print/routing";
import { isOffline } from "@/lib/online-status";
import { tableLabel } from "@/lib/table";
import { publicBaseUrl } from "@/lib/public-url";
import { readDeviceCache } from "@/lib/device-cache";
import { refreshPosCatalog, resolveMenuImage, subscribePosCatalog } from "@/lib/pos-assets";
import { toast } from "sonner";
import { localizeError } from "@/lib/localized-error";

export const Route = createFileRoute("/_app/order/$orderId")({ component: OrderPage });

const VOID_PRESETS = [
  { key: "void_reason_changed_mind" as const },
  { key: "void_reason_wrong_order" as const },
  { key: "void_reason_other" as const },
] satisfies { key: "void_reason_changed_mind" | "void_reason_wrong_order" | "void_reason_other" }[];

const CLOSE_PRESETS = [
  { key: "customer_left", th: "ลูกค้าออกไปแล้ว", en: "Customer left" },
  { key: "wrong_table",   th: "สั่งผิดโต๊ะ",     en: "Wrong table"    },
  { key: "test_order",    th: "ออเดอร์ทดสอบ",    en: "Test order"     },
  { key: "close_other",   th: "อื่นๆ",            en: "Other"          },
];

const CATEGORY_BUTTON_STYLES = [
  "bg-amber-50 hover:bg-amber-100 border-amber-300",
  "bg-blue-50 hover:bg-blue-100 border-blue-300",
  "bg-rose-50 hover:bg-rose-100 border-rose-300",
  "bg-orange-50 hover:bg-orange-100 border-orange-300",
  "bg-yellow-50 hover:bg-yellow-100 border-yellow-300",
  "bg-emerald-50 hover:bg-emerald-100 border-emerald-300",
  "bg-cyan-50 hover:bg-cyan-100 border-cyan-300",
  "bg-violet-50 hover:bg-violet-100 border-violet-300",
];

const CATEGORY_PRESENTATION: Record<string, { order: number; en: string }> = {
  "59fdba25-1e80-4c80-b1fb-24cd5b9b20e5": { order: 10, en: "Recommended" },
  "d786c70f-e3eb-4b88-a82f-ad6c12028f54": { order: 20, en: "Set Menu" },
  "24fb69e4-1b9d-41ea-b609-26f49fb921e9": { order: 30, en: "Stir-Fried Dishes" },
  "747ba159-f4e6-4f25-9c07-10664ca340d6": { order: 40, en: "Soups / Boiled Dishes" },
  "306e9fe3-c781-425d-b402-dadcc67f0c8f": { order: 50, en: "Fried / Roasted" },
  "ef231309-e3f6-4574-a07f-43c5767403fe": { order: 60, en: "Spicy Salads / Som Tam" },
  "10439056-6450-4276-8393-c91909d6bc42": { order: 70, en: "Fried Rice / Rice Dishes" },
  "fdb7fca2-b2c2-44a9-82ac-74448575c9b6": { order: 80, en: "Cooked Rice / Porridge" },
  "7a73b072-789e-49b4-a061-e42a92ae5b3a": { order: 90, en: "Drinks / Ice Cream" },
  "ec4b9304-7672-4d83-8e4a-d8fd6240345e": { order: 100, en: "Alcohol" },
  "59e6e451-994a-4293-a313-e59e8e107d01": { order: 110, en: "Meat & Seafood" },
  "f2b475d5-78f5-4bc0-940f-0b2bcb9df43a": { order: 120, en: "Grilled Mookata" },
  "b177544e-db6a-4ed2-86b4-78674e4e40e2": { order: 130, en: "Snacks" },
  "e1c6f3c1-0c1c-4bb0-ad5d-034ca0d0cf98": { order: 140, en: "General" },
  "d95561e7-c21b-4413-a81c-6053f1982cfe": { order: 150, en: "Add-ons" },
};

type Menu = { id: string; category_id: string | null; name_th: string; name_en: string; name_my: string; price: number; cost?: number; available: boolean; image_url: string | null; sort: number; is_set?: boolean; special_price?: number | null };
type Category = { id: string; name_th: string; name_en: string; name_my: string; sort: number; kitchen_zone_id?: string | null };

type CatalogSettings = {
  vat_enabled?: boolean; vat_mode?: "inclusive" | "exclusive"; vat_rate?: number;
  service_fee_rate?: number; rounding_mode?: RoundingMode; restaurant_name: string;
  max_discount_percent?: number;
  receipt_logo_url?: string | null;
};
type CatalogCache = { menus: Menu[]; categories: Category[]; settings: CatalogSettings };
const CATALOG_CACHE_KEY = "lonmoh:pos:catalog:v1";

function categoryLabel(category: Category, lang: "th" | "en") {
  if (lang === "en") return CATEGORY_PRESENTATION[category.id]?.en ?? (category.name_en || category.name_th);
  return category.name_th || category.name_en;
}
type Item = {
  id: string; menu_id: string | null; name_th: string; name_en: string; name_my: string;
  qty: number; unit_price: number; notes: string | null; modifiers: unknown;
  status: "pending" | "sent" | "served" | "voided";
  sent_at?: string | null;
  round_number?: number | null;
  round_source?: "pos" | "qr" | null;
  set_config?: any;
  is_takeout?: boolean;
};
type ItemDiscount = {
  id: string; bill_id: string; order_item_id: string;
  item_name_th: string | null; item_name_en: string | null;
  qty: number; type: "percent" | "fixed"; value: number; amount: number; reason: string | null;
};
type AddonOption = { id: string; name: string; price: number };
type AddonGroup = { id: string; name: string; kitchen_name: string | null; max_select: number; min_select?: number; addon_options: AddonOption[] };
type SelectedAddon = { group_id: string; group_name: string; option_id: string; option_name: string; price: number };
type Modifier = { option_id: string; group_name: string; option_name: string; price: number; qty: number };
type RoundingMode = "none" | "nearest_whole" | "up_whole" | "down_whole";

const roundMoney = (value: number) => Math.round(value * 100) / 100;
function previewTotals(
  afterDiscount: number,
  vatEnabled: boolean,
  vatMode: "inclusive" | "exclusive",
  vatRatePercent: number,
  serviceFeeRatePercent: number,
  roundingMode: RoundingMode,
) {
  const serviceFeeAmount = roundMoney(afterDiscount * serviceFeeRatePercent / 100);
  const taxable = afterDiscount + serviceFeeAmount;
  const vatAmount = !vatEnabled ? 0 : vatMode === "exclusive"
    ? roundMoney(taxable * vatRatePercent / 100)
    : roundMoney(taxable - taxable / (1 + vatRatePercent / 100));
  const beforeRounding = vatMode === "exclusive" ? taxable + vatAmount : taxable;
  const rounded = roundingMode === "nearest_whole" ? Math.round(beforeRounding)
    : roundingMode === "up_whole" ? Math.ceil(beforeRounding)
    : roundingMode === "down_whole" ? Math.floor(beforeRounding)
    : roundMoney(beforeRounding);
  return { serviceFeeAmount, vatAmount, roundingAdjustment: roundMoney(rounded - beforeRounding), total: rounded };
}

function MenuCardImage({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  const [localSrc, setLocalSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!src) { setLocalSrc(null); return; }
    void resolveMenuImage(src).then((resolved) => { if (live) setLocalSrc(resolved); });
    return () => { live = false; };
  }, [src]);
  if (!src || failed) {
    return (
      <div className="w-full aspect-[4/3] bg-muted flex items-center justify-center text-5xl select-none" aria-hidden="true">
        🍽️
      </div>
    );
  }
  return (
    <img
      src={localSrc ?? src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="w-full aspect-[4/3] object-contain bg-muted"
      onError={() => setFailed(true)}
    />
  );
}

function OrderPage() {
  const { orderId } = Route.useParams();
  const { t, lang } = useI18n();
  const { staff } = useAuth();
  const nav = useNavigate();
  const cachedCatalog = readDeviceCache<CatalogCache>(CATALOG_CACHE_KEY);
  const [menus, setMenus] = useState<Menu[]>(() => cachedCatalog?.menus ?? []);
  const [cats, setCats] = useState<Category[]>(() => cachedCatalog?.categories ?? []);
  // Rendering every menu image under "All" on each table transition is costly
  // on the SUNMI. Start with one category; All remains available on demand.
  const [activeCat, setActiveCat] = useState<string | "all">(() => cachedCatalog?.categories[0]?.id ?? "all");
  const [categoryPage, setCategoryPage] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const sendAttemptRef = useRef<{ idsKey: string; submissionId: string } | null>(null);
  const sendingRoundRef = useRef(false);
  const [selected, setSelected] = useState<Menu | null>(null);
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState("");
  const [addonGroups, setAddonGroups] = useState<AddonGroup[]>([]);
  const [selectedAddons, setSelectedAddons] = useState<Map<string, SelectedAddon>>(new Map());
  const [voidItem, setVoidItem] = useState<Item | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidPreset, setVoidPreset] = useState<string>("");
  const [tableCode, setTableCode] = useState<string>("");
  const [tableRawCode, setTableRawCode] = useState<string>("");
  const [tableId, setTableId] = useState<string>("");
  const [tableHasQrAlert, setTableHasQrAlert] = useState(false);
  const [orderSource, setOrderSource] = useState<string>("pos");
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [staffDebtorName, setStaffDebtorName] = useState<string | null>(null);
  const [recordingStaffTab, setRecordingStaffTab] = useState(false);
  const [staffDiscountOpen, setStaffDiscountOpen] = useState(false);
  const [staffDiscountType, setStaffDiscountType] = useState<"percent" | "fixed">("percent");
  const [staffDiscountValue, setStaffDiscountValue] = useState(0);
  const [closeTableOpen, setCloseTableOpen] = useState(false);
  const [closeReason, setCloseReason] = useState("");
  const [closePreset, setClosePreset] = useState("");
  const [moveTableOpen, setMoveTableOpen] = useState(false);
  const [availableTables, setAvailableTables] = useState<{ id: string; code: string }[]>([]);
  const [selectedSet, setSelectedSet] = useState<SetDef | null>(null);

  // Bill preview
  const [billOpen, setBillOpen] = useState(false);
  const [customerViewOpen, setCustomerViewOpen] = useState(false);
  const [settingsVatMode, setSettingsVatMode] = useState<"inclusive" | "exclusive">("inclusive");
  const [settingsVatRate, setSettingsVatRate] = useState(7);
  const [settingsVatEnabled, setSettingsVatEnabled] = useState(true);
  const [settingsServiceFeeRate, setSettingsServiceFeeRate] = useState(0);
  const [settingsRoundingMode, setSettingsRoundingMode] = useState<RoundingMode>("none");
  const [settingsMaxDiscountPercent, setSettingsMaxDiscountPercent] = useState(100);
  const [reservedPoints, setReservedPoints] = useState(0);
  const [reservedPointsDiscount, setReservedPointsDiscount] = useState(0);
  const [restaurantName, setRestaurantName] = useState("");
  const [receiptLogoUrl, setReceiptLogoUrl] = useState<string | null>(null);
  const [reprintingRound, setReprintingRound] = useState<number | null>(null);
  const [guestCount, setGuestCount] = useState(1);
  const [guestDraft, setGuestDraft] = useState(1);
  const [guestDialogOpen, setGuestDialogOpen] = useState(false);
  const [savingGuests, setSavingGuests] = useState(false);
  const [currentBillId, setCurrentBillId] = useState<string | null>(null);
  const [itemDiscounts, setItemDiscounts] = useState<ItemDiscount[]>([]);
  const [itemDiscOpen, setItemDiscOpen] = useState(false);
  const [itemDiscItemId, setItemDiscItemId] = useState("");
  const [itemDiscQty, setItemDiscQty] = useState(1);
  const [itemDiscType, setItemDiscType] = useState<"percent" | "fixed">("percent");
  const [itemDiscValue, setItemDiscValue] = useState(0);
  const [itemDiscReason, setItemDiscReason] = useState("");

  // Retain the fast device snapshot while refreshing staff availability in the
  // background. Focus/reconnect and periodic checks also catch other devices.
  useEffect(() => {
    const applyCatalog = () => {
      const catalog = readDeviceCache<CatalogCache>(CATALOG_CACHE_KEY);
      if (!catalog) return;
      setMenus(catalog.menus);
      setCats(catalog.categories);
      setSelected((current) => current && !catalog.menus.some((menu) => menu.id === current.id) ? null : current);
    };
    const refresh = (force = false) => {
      if (document.visibilityState === "hidden") return;
      void refreshPosCatalog(force).catch(() => {
        toast.warning(lang === "th" ? "อัปเดตเมนูไม่สำเร็จ กำลังใช้ข้อมูลที่บันทึกไว้" : "Menu refresh failed. Using saved menu data.", { id: "pos-catalog-refresh" });
      });
    };
    const onResume = () => refresh(true);
    const unsubscribe = subscribePosCatalog(applyCatalog);
    applyCatalog();
    refresh();
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onResume);
    document.addEventListener("visibilitychange", onResume);
    const timer = window.setInterval(() => refresh(true), 30_000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [lang]);

  useEffect(() => {
    const s = cachedCatalog?.settings;
    if (!s) return;
    setSettingsVatEnabled(s.vat_enabled ?? true);
    setSettingsVatMode(s.vat_mode || "inclusive");
    setSettingsVatRate(Number(s.vat_rate) || 7);
    setSettingsServiceFeeRate(Number(s.service_fee_rate ?? 0));
    setSettingsRoundingMode(s.rounding_mode || "none");
    setSettingsMaxDiscountPercent(Number(s.max_discount_percent ?? 100));
    setRestaurantName(s.restaurant_name);
    setReceiptLogoUrl(s.receipt_logo_url ?? null);
    // Cache is a startup snapshot; the network refresh remains authoritative.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadOrderState = async () => {
    const [{ data: it }, { data: ord }, { data: reservedBill }] = await Promise.all([
      supabase.from("order_items").select("*").eq("order_id", orderId).order("sent_at", { ascending: true, nullsFirst: true }),
      supabase.from("orders").select("table_id,source,order_number,staff_debtor_id,guests").eq("id", orderId).single(),
      (supabase as any).from("bills").select("id,points_redeemed,loyalty_discount_amount").eq("order_id", orderId).maybeSingle(),
    ]);
    if (it) setItems(it as Item[]);
    setReservedPoints(Math.max(0, Math.floor(Number((reservedBill as any)?.points_redeemed ?? 0))));
    setReservedPointsDiscount(Math.max(0, Number((reservedBill as any)?.loyalty_discount_amount ?? 0)));
    const billId = (reservedBill as any)?.id ?? null;
    setCurrentBillId(billId);
    if (billId) {
      const { data: discounts } = await (supabase as any).from("order_item_discounts").select("*").eq("bill_id", billId).order("created_at");
      setItemDiscounts((discounts ?? []) as ItemDiscount[]);
    } else {
      setItemDiscounts([]);
    }
    if (ord) {
      setGuestCount(Math.max(1, Number((ord as any).guests ?? 1)));
      setOrderSource((ord as any).source ?? "pos");
      setOrderNumber((ord as any).order_number ?? null);
      if ((ord as any).staff_debtor_id) {
        const { data: people } = await supabase.rpc("list_staff");
        const debtor = (people ?? []).find((person) => person.id === (ord as any).staff_debtor_id);
        setStaffDebtorName(debtor?.name ?? null);
      } else {
        setStaffDebtorName(null);
      }
    }
    if (ord?.table_id) {
      setTableId(ord.table_id);
      const { data: tbl } = await supabase.from("restaurant_tables").select("code,has_qr_alert").eq("id", ord.table_id).single();
      if (tbl) {
        setTableCode(tableLabel(tbl.code));
        setTableRawCode(tbl.code);
        setTableHasQrAlert(Boolean((tbl as any).has_qr_alert));
      }
    }
  };

  useEffect(() => {
    void loadOrderState();
    const ch = supabase
      .channel(`order-${orderId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_items", filter: `order_id=eq.${orderId}` }, () => loadOrderState())
      .subscribe();

    // Realtime can briefly disconnect on the SUNMI device while Android sleeps
    // or changes network state. Polling keeps QR orders visible even if an event
    // is missed, and focus/visibility refreshes update the screen immediately.
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadOrderState();
    }, 2_000);
    const refresh = () => {
      if (document.visibilityState === "visible") void loadOrderState();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  // Build a flat ordered list: iterate cats in DB order (already sorted by cat.sort),
  // then append each category's items sorted by menu.sort.
  // This guarantees grouping: Set Menu → … → LON-CUP, regardless of global menu.sort values.
  const allMenusSorted = useMemo(() => {
    const byCategory = new Map<string, Menu[]>();
    for (const m of menus) {
      const key = m.category_id ?? "__none__";
      if (!byCategory.has(key)) byCategory.set(key, []);
      byCategory.get(key)!.push(m);
    }
    // Keep the order stable even when imported menus share the same sort value.
    for (const bucket of byCategory.values()) {
      bucket.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name_th.localeCompare(b.name_th, "th") || a.id.localeCompare(b.id));
    }
    // Walk categories in their DB-sorted order (cats is already .order("sort"))
    const result: Menu[] = [];
    for (const cat of cats) {
      const items = byCategory.get(cat.id);
      if (items) result.push(...items);
    }
    // Append uncategorised items at the end
    const none = byCategory.get("__none__");
    if (none) result.push(...none);
    return result;
  }, [menus, cats]);

  const filteredMenus = useMemo(
    () => activeCat === "all" ? allMenusSorted : allMenusSorted.filter((m) => m.category_id === activeCat),
    [allMenusSorted, activeCat],
  );

  // Group the visible menus under their category (MERI-style sections with a header).
  const menuSections = useMemo(() => {
    const chosen = activeCat === "all" ? cats : cats.filter((c) => c.id === activeCat);
    const byCat = new Map<string, Menu[]>();
    for (const m of filteredMenus) {
      const k = m.category_id ?? "__none__";
      if (!byCat.has(k)) byCat.set(k, []);
      byCat.get(k)!.push(m);
    }
    return chosen
      .map((c) => ({ cat: c, items: byCat.get(c.id) ?? [] }))
      .filter((s) => s.items.length > 0);
  }, [filteredMenus, cats, activeCat]);

  const categoryPages = useMemo(() => {
    const options: ({ id: "all" } | { id: string; category: Category })[] = [
      { id: "all" },
      ...cats.map((category) => ({ id: category.id, category })),
    ];
    return Array.from({ length: Math.ceil(options.length / 8) }, (_, index) =>
      options.slice(index * 8, index * 8 + 8),
    );
  }, [cats]);

  const openMenu = async (m: Menu) => {
    if (m.is_set) {
      const db = supabase as any;
      const { data: links } = await db.from("menu_set_items").select("set_menu_id,child_menu_id,quantity,group_key,group_name,min_select,max_select,sort_order").eq("set_menu_id", m.id).order("sort_order");
      const childIds = [...new Set(((links ?? []) as any[]).map((row) => row.child_menu_id))];
      if (childIds.length > 0) {
        const { data: children } = await db.from("menus").select("id,name_th,name_en,cost").in("id", childIds);
        const childById = new Map(((children ?? []) as any[]).map((child) => [child.id, child]));
        const rows = ((links ?? []) as any[]).flatMap((row) => {
          const child = childById.get(row.child_menu_id);
          return child ? [{ ...row, child }] : [];
        }) as SetItemRow[];
        const published = buildSetDef(m, rows);
        if (published) { setSelectedSet(published); return; }
      }
      toast.error(lang === "th" ? "ยังไม่มีข้อมูล SET จาก Manager" : "No Manager SET configuration published");
      return;
    }
    // Detect set-menu items by name (e.g. "Lon Moh - SET A", "Lon Moh - SET B", "Lon Moh - SET C")
    const combined = `${m.name_en} ${m.name_th}`.toLowerCase();
    const setId = combined.includes("set a") ? "A" : combined.includes("set b") ? "B" : combined.includes("set c") ? "C" : null;
    if (setId) {
      const setDef = SETS.find(s => s.id === setId);
      if (setDef) { setSelectedSet(setDef); return; }
    }
    setSelected(m); setQty(1); setNotes(""); setSelectedAddons(new Map()); setAddonGroups([]);
    // Two-step fetch (avoids relying on FK declarations for PostgREST nested selects)
    const db = supabase as any;
    // Step 1: get group_ids linked to this menu item
    const { data: links } = await db
      .from("menu_addons")
      .select("group_id")
      .eq("menu_id", m.id);
    const groupIds = ((links ?? []) as { group_id: string }[]).map((r) => r.group_id);
    if (groupIds.length === 0) return;
    // Step 2: fetch each group with its options
    const { data: groups, error: groupErr } = await db
      .from("addon_groups")
      .select("*, addon_options(id, name, price)")
      .in("id", groupIds);
    if (groupErr) { console.error("[addons] addon_groups fetch error:", groupErr.message); return; }
    // Normalise: addon_options may be null if FK not wired in PostgREST
    const fetched = ((groups ?? []) as any[]).map((g) => ({
      ...g,
      addon_options: (g.addon_options ?? []) as AddonOption[],
    })) as AddonGroup[];
    console.log("[addons] groupIds:", groupIds, "fetched groups:", fetched);
    setAddonGroups(fetched);
  };

  // Toggle an add-on option like a checkbox, enforcing the group's max_select.
  // max_select === 1 behaves like a radio (picking one clears the other in the group).
  const toggleAddon = (group: AddonGroup, opt: AddonOption) => {
    setSelectedAddons((prev) => {
      const next = new Map(prev);
      if (next.has(opt.id)) { next.delete(opt.id); return next; }
      const inGroup = Array.from(next.values()).filter((a) => a.group_id === group.id);
      const max = group.max_select ?? 1;
      if (max <= 1) {
        for (const a of inGroup) next.delete(a.option_id);
      } else if (inGroup.length >= max) {
        return next; // group is full — ignore extra taps
      }
      next.set(opt.id, {
        group_id: group.id,
        group_name: group.kitchen_name ?? group.name,
        option_id: opt.id,
        option_name: opt.name,
        price: opt.price,
      });
      return next;
    });
  };

  const addToOrder = async () => {
    if (!selected) return;
    if (isOffline()) { toast.error(t("err_offline")); return; }
    // Add-on groups with a minimum must be chosen before the dish can be added.
    const missing = addonGroups.find(
      (group) =>
        Array.from(selectedAddons.values()).filter((a) => a.group_id === group.id).length <
        (group.min_select ?? 0),
    );
    if (missing) {
      toast.error(
        lang === "th"
          ? `กรุณาเลือกอย่างน้อย ${missing.min_select} อย่าง: ${missing.name}`
          : `Please choose at least ${missing.min_select}: ${missing.name}`,
      );
      return;
    }
    const addonsArr = Array.from(selectedAddons.values());
    const addonPrice = addonsArr.reduce((s, a) => s + a.price, 0);
    // A featured "Today's Special" price applies on every channel — charge it
    // here (base + add-ons), same as the customer QR order path.
    const basePrice = selected.special_price ?? selected.price;
    const unit_price = basePrice + addonPrice;
    const modifiers: Modifier[] | null = addonsArr.length > 0
      ? addonsArr.map((a) => ({ option_id: a.option_id, group_name: a.group_name, option_name: a.option_name, price: a.price, qty: 1 }))
      : null;
    const { error } = await (supabase as any).from("order_items").insert({
      order_id: orderId, menu_id: selected.id,
      name_th: selected.name_th, name_en: selected.name_en, name_my: selected.name_my,
      qty, unit_price, unit_cost: selected.cost ?? 0, notes: notes || null, modifiers, status: "pending",
    });
    if (error) toast.error(localizeError(error, lang, "order"));
    setSelected(null);
  };

  const addSetToOrder = async (config: SetConfig) => {
    const setDef = selectedSet ?? SETS.find(s => s.id === config.set_id);
    if (!setDef) return;
    const kitchenNotes = formatSetKitchenNotes(config);
    const { error } = await (supabase as any).from("order_items").insert({
      order_id: orderId,
      menu_id: setDef.menu_id ?? null,
      name_th: setDef.name_th,
      name_en: setDef.name_en,
      name_my: setDef.name_en,
      qty: 1,
      unit_price: setDef.price,
      unit_cost: setConfigCost(config),
      notes: kitchenNotes,
      status: "pending",
      set_config: config,
    });
    if (error) {
      toast.error(localizeError(error, lang, "order"));
      return;
    }
    setSelectedSet(null);
  };

  const adjustQty = async (item: Item, delta: number) => {
    if (item.status !== "pending") return;
    if (itemDiscounts.some((discount) => discount.order_item_id === item.id)) {
      toast.error(lang === "th" ? "ลบส่วนลดรายการก่อนเปลี่ยนจำนวน" : "Remove the item discount before changing quantity");
      return;
    }
    const newQty = item.qty + delta;
    if (newQty <= 0) {
      await supabase.from("order_items").delete().eq("id", item.id);
    } else {
      await supabase.from("order_items").update({ qty: newQty }).eq("id", item.id);
    }
  };

  const toggleItemTakeout = async (item: Item) => {
    if (item.status !== "pending") return;
    const next = !item.is_takeout;
    const { error } = await (supabase as any).from("order_items").update({ is_takeout: next }).eq("id", item.id);
    if (error) {
      toast.error(localizeError(error, lang, "order"));
      return;
    }
    setItems((current) => current.map((row) => row.id === item.id ? { ...row, is_takeout: next } : row));
  };

  const sendToKitchen = async () => {
    const pending = items.filter((i) => i.status === "pending");
    if (pending.length === 0) { toast.info(t("empty_order")); return; }
    if (isOffline()) { toast.error(t("err_offline")); return; }
    const orderType = items.some((i) => i.status === "sent") ? "added" : "new";
    const ids = pending.map((p) => p.id);
    // One stable submission id per send action: a timeout/retry of the same
    // unsent items reuses it, so the DB returns the original committed round.
    const idsKey = [...ids].sort().join(",");
    if (sendAttemptRef.current?.idsKey !== idsKey) sendAttemptRef.current = { idsKey, submissionId: crypto.randomUUID() };
    const submissionId = sendAttemptRef.current.submissionId;
    if (sendingRoundRef.current) return;
    sendingRoundRef.current = true;
    try {
    const sentAt = new Date().toISOString();
    const roundNumber = 0; // authoritative round is assigned by the database
    // Queue print jobs — kitchen (Burmese) + counter (order copy)
    type Zone = { id: string; name_th: string; name_en: string; sort: number; print_to_kitchen: boolean; counter_group: string };
    const zoneById = new Map<string, Zone>();
    const categoryById = new Map(cats.map((cat) => [cat.id, cat]));
    const menuById = new Map(menus.map((menu) => [menu.id, menu]));
    const { data: zones } = await supabase.from("kitchen_zones").select("id,name_th,name_en,sort,print_to_kitchen,counter_group").eq("active", true).order("sort");
    for (const zone of (zones ?? []) as Zone[]) zoneById.set(zone.id, zone);

    const lines = pending.map((p) => {
      const sc = p.set_config as SetConfig | null | undefined;
      const menu = p.menu_id ? menuById.get(p.menu_id) : null;
      const category = menu?.category_id ? categoryById.get(menu.category_id) : null;
      const zone = category?.kitchen_zone_id ? zoneById.get(category.kitchen_zone_id) : null;
      const routeToFront = isFrontCounterCategory(category);
      const zoneLabel = routeToFront ? "FRONT" : zone ? (lang === "th" ? zone.name_th : zone.name_en) : "Main Kitchen";
      const zoneId = routeToFront ? "__front__" : zone?.id ?? "__main__";
      // print_to_kitchen = the zone TYPE: true = Kitchen zone (prints to the
      // kitchen printer, and its food is also copied onto the counter FOOD ticket);
      // false = Front zone (combined onto one counter FRONT ticket).
      const printToKitchen = routeToFront ? false : zone?.print_to_kitchen ?? true;
      if (sc) {
        const setNotes = formatSetKitchenNotes(sc);
        const prefix = p.is_takeout ? "[ TAKEOUT ] " : "";
        return { name_my: `${prefix}${p.name_en}`, name_en: `${prefix}${p.name_en}`, name_th: `${prefix}${p.name_th}`, qty: p.qty, notes: setNotes, modifiers: null, set_config: sc, zoneId, zoneLabel, printToKitchen };
      }
      const prefix = p.is_takeout ? "[ TAKEOUT ] " : "";
      return { name_my: `${prefix}${p.name_my}`, name_en: `${prefix}${p.name_en}`, name_th: `${prefix}${p.name_th}`, qty: p.qty, notes: p.notes, modifiers: (p.modifiers as Modifier[] | null) ?? null, zoneId, zoneLabel, printToKitchen };
    });
    const displayLabel = orderSource === "takeout" ? `Takeout ${orderNumber ?? ""}` : orderSource === "staff_meal" ? `Staff ${orderNumber ?? ""}` : tableCode;
    const stripZone = ({ zoneId: _z, zoneLabel: _zl, printToKitchen: _pk, ...line }: (typeof lines)[number]) => line;
    const baseTicket = { kind: "order_ticket" as const, table: displayLabel, source: "pos" as const, order_type: orderType, sent_at: sentAt, round_number: roundNumber };

    // Kitchen tickets: one per kitchen zone (Main Kitchen / Soup / Salad-Somtum …).
    const grouped = new Map<string, { zoneLabel: string; lines: ReturnType<typeof stripZone>[] }>();
    for (const line of lines) {
      if (!line.printToKitchen) continue;
      const entry = grouped.get(line.zoneId) ?? { zoneLabel: line.zoneLabel, lines: [] };
      entry.lines.push(stripZone(line));
      grouped.set(line.zoneId, entry);
    }
    const kitchenJobs = [...grouped.values()].map((group, index, all) => ({
      printer: "kitchen" as const,
      payload: {
        ...baseTicket,
        ticket_type: "kitchen",
        route_version: 2,
        lines: group.lines,
        language: "my",
        department: group.zoneLabel,
        station: group.zoneLabel,
        footer: "kitchen" as const,
        alert_beep: true,
        ticketIndex: index + 1,
        ticketTotal: all.length,
      },
    }));

    // Counter output is deliberately two separate paper tickets:
    // 1) kitchen-food checklist, 2) front-prepared drinks/rice/desserts.
    // printCounterJobs sends both documents in one native transport write, with
    // an ESC/POS cut command at the end of each document, so neither is dropped.
    const counterTickets: CounterPrintPayload[] = [];
    const foodLines = lines.filter((line) => line.printToKitchen).map(stripZone);
    if (foodLines.length) counterTickets.push({
      ...baseTicket,
      ticket_type: "kitchen_check",
      route_version: 3,
      lines: foodLines,
      language: "my",
      department: "KITCHEN CHECK",
      station: "KITCHEN CHECK",
      footer: "counter",
    });
    const frontLines = lines.filter((line) => !line.printToKitchen).map(stripZone);
    if (frontLines.length) counterTickets.push({
      ...baseTicket,
      ticket_type: "front",
      route_version: 3,
      lines: frontLines,
      language: "th",
      department: "COUNTER",
      station: "COUNTER",
      footer: "counter",
    });
    // Items, round, submission receipt, and every ticket commit in one
    // transaction. Printer state never affects whether the round is sent.
    const printJobs = [
      ...kitchenJobs.map((job) => ({ printer: "kitchen" as const, payload: preparePayloadForOutbox(job.payload as CounterPrintPayload), batch: false })),
      ...counterTickets.map((payload) => ({ printer: "counter" as const, payload: preparePayloadForOutbox(payload), batch: true })),
    ];
    const { data: submitted, error: submitError } = await (supabase as any).rpc("submit_pos_round_safely", {
      p_submission_id: submissionId,
      p_order_id: orderId,
      p_item_ids: ids,
      p_print_jobs: printJobs,
    });
    if (submitError || !submitted?.[0]) {
      toast.error(localizeError(submitError, lang, "sendKitchen"));
      return;
    }
    sendAttemptRef.current = null;
    setItems((current) => current.map((row) => ids.includes(row.id)
      ? { ...row, status: "sent", round_number: Number(submitted[0].round_number), round_source: "pos" }
      : row));
    toast.success(t("send_to_kitchen") + " ✓");
    } finally {
      sendingRoundRef.current = false;
    }
  };

  const requestVoid = (item: Item) => {
    setVoidItem(item); setVoidReason(""); setVoidPreset("");
  };

  const closeVoidDialog = () => {
    setVoidItem(null); setVoidReason(""); setVoidPreset("");
  };

  const performVoid = async () => {
    if (!voidItem || !voidReason.trim()) return;
    await doVoid();
  };

  const doVoid = async () => {
    if (!voidItem) return;
    await supabase.from("order_items").update({
      status: "voided", void_reason: voidReason, voided_by: staff?.id, voided_at: new Date().toISOString(),
    }).eq("id", voidItem.id);
    await supabase.from("voids").insert({
      order_item_id: voidItem.id, reason: voidReason, voided_by: staff?.id,
      amount: voidItem.qty * voidItem.unit_price,
    });
    await (supabase as any).from("order_item_discounts").delete().eq("order_item_id", voidItem.id);
    setVoidItem(null); setVoidReason(""); setVoidPreset("");
    toast.success(t("voided"));
  };

  const ensureBill = async () => {
    const live = items.filter((i) => i.status !== "voided");
    if (live.length === 0) return null;
    // One authoritative bill per order, created atomically in the database.
    const { data: billId, error: billError } = await (supabase as any).rpc("get_or_create_bill", { p_order_id: orderId });
    if (billError) throw billError;
    const bill = billId ? { id: billId as string } : null;
    if (bill?.id) setCurrentBillId(bill.id);
    return bill?.id ?? null;
  };

  const goToPayment = async () => {
    const live = items.filter((i) => i.status !== "voided");
    if (live.length === 0) { toast.error(t("empty_order")); return; }
    const pending = live.some((i) => i.status === "pending");
    if (pending) { toast.error(lang === "th" ? "กรุณาส่งออเดอร์เข้าครัวก่อน" : "Send the order to the kitchen first"); return; }
    const billId = await ensureBill();
    if (billId) {
      if (tableId) await supabase.from("restaurant_tables").update({ status: "bill_requested" }).eq("id", tableId);
      nav({ to: "/payment/$billId", params: { billId } });
    }
  };

  const recordOnStaffTab = async () => {
    if (!staff || recordingStaffTab) return;
    const live = items.filter((item) => item.status !== "voided");
    if (live.length === 0) { toast.error(t("empty_order")); return; }
    if (live.some((item) => item.status === "pending")) {
      toast.error(lang === "th" ? "กรุณาส่งออเดอร์เข้าครัวก่อน" : "Send the order to the kitchen first");
      return;
    }
    setRecordingStaffTab(true);
    try {
      const { data, error } = await (supabase as any).rpc("record_staff_tab_charge", {
        p_order_id: orderId,
        p_charged_by: staff.id,
        p_discount_type: staffDiscountValue > 0 ? staffDiscountType : null,
        p_discount_value: staffDiscountValue,
      });
      if (error || !data?.[0]) throw error ?? new Error("Could not record staff tab");
      toast.success(`${staffDebtorName ?? "Staff"} · ฿${Number(data[0].amount).toFixed(2)} recorded`);
      nav({ to: "/pos" });
    } catch (error) {
      toast.error(localizeError(error, lang, "staffTabStart"));
    } finally {
      setRecordingStaffTab(false);
    }
  };

  const loadAvailableTables = async () => {
    const { data } = await supabase.from("restaurant_tables").select("id,code").eq("status", "available").order("code");
    setAvailableTables(data ?? []);
  };

  // Reprint the table's self-order QR slip anytime (not only when opening the table).
  const reprintTableQr = async () => {
    if (isOffline()) { toast.error(t("err_offline")); return; }
    if (!tableRawCode) return;
    const { data: tbl } = await supabase
      .from("restaurant_tables")
      .select("guests")
      .eq("id", tableId)
      .maybeSingle();
    await printCounter({
      kind: "table_qr",
      table: tableCode,
      url: `${publicBaseUrl()}/menu/${encodeURIComponent(tableRawCode)}?order_id=${encodeURIComponent(orderId)}`,
      // The queue bridge prints this as native ESC/POS text. Keep it ASCII:
      // this counter printer's firmware corrupts Thai text in that mode.
      restaurant: "LONMOH",
      guests: Number((tbl as { guests?: number } | null)?.guests ?? 0),
    }, { jobKey: `table-qr-reprint:${orderId}:${crypto.randomUUID()}`, sourceType: "table_qr", sourceId: orderId });
    toast.success(`QR printed · ${t("table")} ${tableCode}`);
  };

  const openGuestDialog = () => {
    setGuestDraft(guestCount);
    setGuestDialogOpen(true);
  };

  const saveGuestCount = async () => {
    if (!tableId || guestDraft < 1 || savingGuests) return;
    setSavingGuests(true);
    try {
      const [{ error: orderError }, { error: tableError }] = await Promise.all([
        supabase.from("orders").update({ guests: guestDraft }).eq("id", orderId),
        supabase.from("restaurant_tables").update({ guests: guestDraft }).eq("id", tableId),
      ]);
      if (orderError || tableError) throw orderError ?? tableError;
      setGuestCount(guestDraft);
      setGuestDialogOpen(false);
      toast.success(lang === "th" ? `แก้จำนวนลูกค้าเป็น ${guestDraft} คนแล้ว` : `Guest count updated to ${guestDraft}`);
    } catch (error) {
      toast.error(localizeError(error, lang, "save"));
    } finally {
      setSavingGuests(false);
    }
  };

  const openCloseTable = () => {
    setCloseTableOpen(true);
  };

  const openMoveTable = async () => {
    await loadAvailableTables();
    setMoveTableOpen(true);
  };

  const acknowledgeQrAlert = async () => {
    if (!tableId) return;
    await supabase.from("restaurant_tables").update({ has_qr_alert: false }).eq("id", tableId);
    setTableHasQrAlert(false);
    toast.success(lang === "th" ? "รับทราบออเดอร์ QR แล้ว" : "QR order checked");
  };

  const doCloseTable = async () => {
    // For table orders, tableId is required; for takeout/staff meal it can be absent
    const isTableOrder = orderSource === "pos" || orderSource === "qr";
    if (isTableOrder && !tableId) return;
    const unpaid = items.filter((i) => i.status !== "voided");
    // If there are unpaid items, a reason must be selected
    if (unpaid.length > 0 && !closeReason.trim()) return;

    const reason = closeReason.trim() || (lang === "th" ? "ปิดโต๊ะ" : "Table closed");
    const { error: cancelErr } = await (supabase as any).rpc("cancel_table_order_safely", {
      p_order_id: orderId,
      p_reason: reason,
      p_closed_by: staff?.id ?? null,
    });

    if (cancelErr) {
      toast.error(localizeError(cancelErr, lang, "order"));
      return;
    }

    setCloseTableOpen(false);
    setCloseReason("");
    setClosePreset("");
    toast.success(lang === "th" ? "ปิดโต๊ะแล้ว" : "Table closed");
    nav({ to: "/pos" });
  };

  const doMoveTable = async (targetId: string) => {
    if (!tableId) return;
    const { data, error } = await (supabase as any).rpc("move_table_order_safely", {
      p_order_id: orderId,
      p_target_table_id: targetId,
      p_moved_by: staff?.id ?? null,
    });
    const moved = data?.[0];
    if (error || !moved) {
      toast.error(localizeError(error, lang, "moveTable"));
      await loadOrderState();
      return;
    }
    setTableId(targetId);
    setTableCode(tableLabel(moved.target_table_code));
    setTableRawCode(moved.target_table_code);
    setMoveTableOpen(false);
    toast.success(lang === "th" ? `ย้ายไปโต๊ะ ${moved.target_table_code}` : `Moved to table ${moved.target_table_code}`);
  };

  const liveItems = items.filter((i) => i.status !== "voided");
  const pendingCount = liveItems.filter((i) => i.status === "pending").length;
  const subtotal = liveItems.reduce((s, i) => s + i.qty * Number(i.unit_price), 0);
  const itemDiscountTotal = roundMoney(itemDiscounts.reduce((sum, discount) => sum + Number(discount.amount), 0));
  const selectedItemForDiscount = liveItems.find((item) => item.id === itemDiscItemId) ?? null;
  const selectedItemDiscountBase = selectedItemForDiscount
    ? roundMoney(Math.min(itemDiscQty, selectedItemForDiscount.qty) * Number(selectedItemForDiscount.unit_price))
    : 0;
  const itemDiscPreviewAmount = selectedItemForDiscount
    ? itemDiscType === "percent"
      ? roundMoney(selectedItemDiscountBase * Math.min(100, itemDiscValue) / 100)
      : Math.min(roundMoney(itemDiscValue), selectedItemDiscountBase)
    : 0;

  const openItemDiscount = async (item: Item) => {
    const billId = currentBillId ?? await ensureBill();
    if (!billId) { toast.error(t("empty_order")); return; }
    const existing = itemDiscounts.find((discount) => discount.order_item_id === item.id);
    setItemDiscItemId(item.id);
    setItemDiscQty(existing?.qty ?? 1);
    setItemDiscType(existing?.type ?? "percent");
    setItemDiscValue(Number(existing?.value ?? 0));
    setItemDiscReason(existing?.reason ?? "");
    setItemDiscOpen(true);
  };

  const saveItemDiscount = async () => {
    const billId = currentBillId ?? await ensureBill();
    if (!billId || !staff || !selectedItemForDiscount || itemDiscPreviewAmount <= 0) return;
    const existing = itemDiscounts.find((discount) => discount.order_item_id === selectedItemForDiscount.id);
    const nextItemDiscountTotal = roundMoney(itemDiscountTotal - Number(existing?.amount ?? 0) + itemDiscPreviewAmount);
    const maxDiscount = roundMoney(subtotal * settingsMaxDiscountPercent / 100);
    if (nextItemDiscountTotal > maxDiscount) {
      toast.error(lang === "th" ? `ส่วนลดรวมสูงสุด ${settingsMaxDiscountPercent}%` : `Maximum combined discount is ${settingsMaxDiscountPercent}%`);
      return;
    }
    const { error } = await (supabase as any).from("order_item_discounts").upsert({
      bill_id: billId,
      order_item_id: selectedItemForDiscount.id,
      item_name_th: selectedItemForDiscount.name_th,
      item_name_en: selectedItemForDiscount.name_en,
      qty: Math.max(1, Math.min(itemDiscQty, selectedItemForDiscount.qty)),
      type: itemDiscType,
      value: itemDiscValue,
      amount: itemDiscPreviewAmount,
      reason: itemDiscReason.trim() || null,
      applied_by: staff.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "bill_id,order_item_id" });
    if (error) { toast.error(localizeError(error, lang, "save")); return; }

    const { data: billDiscountRows } = await (supabase as any).from("bill_discounts").select("amount").eq("bill_id", billId);
    const billLevelDiscount = roundMoney((billDiscountRows ?? []).reduce((sum: number, row: any) => sum + Number(row.amount), 0));
    const nextDiscountTotal = roundMoney(nextItemDiscountTotal + billLevelDiscount);
    const nextAfterDiscount = Math.max(0, subtotal - nextDiscountTotal - reservedPointsDiscount);
    const nextTotals = previewTotals(nextAfterDiscount, settingsVatEnabled, settingsVatMode, settingsVatRate, settingsServiceFeeRate, settingsRoundingMode);
    await (supabase as any).from("bills").update({
      subtotal,
      discount_amount: nextDiscountTotal,
      service_fee_rate: settingsServiceFeeRate,
      service_fee_amount: nextTotals.serviceFeeAmount,
      rounding_mode: settingsRoundingMode,
      rounding_adjustment: nextTotals.roundingAdjustment,
      vat_amount: nextTotals.vatAmount,
      total: nextTotals.total,
    }).eq("id", billId);
    setItemDiscOpen(false);
    await loadOrderState();
    toast.success(lang === "th" ? "ใส่ส่วนลดรายการแล้ว" : "Item discount applied");
  };

  const removeItemDiscount = async () => {
    if (!currentBillId || !selectedItemForDiscount) return;
    const existing = itemDiscounts.find((discount) => discount.order_item_id === selectedItemForDiscount.id);
    if (!existing) return;
    const { error } = await (supabase as any).from("order_item_discounts").delete().eq("id", existing.id);
    if (error) { toast.error(localizeError(error, lang, "save")); return; }
    const nextItemDiscountTotal = Math.max(0, roundMoney(itemDiscountTotal - Number(existing.amount)));
    const { data: billDiscountRows } = await (supabase as any).from("bill_discounts").select("amount").eq("bill_id", currentBillId);
    const billLevelDiscount = roundMoney((billDiscountRows ?? []).reduce((sum: number, row: any) => sum + Number(row.amount), 0));
    const nextDiscountTotal = roundMoney(nextItemDiscountTotal + billLevelDiscount);
    const nextAfterDiscount = Math.max(0, subtotal - nextDiscountTotal - reservedPointsDiscount);
    const nextTotals = previewTotals(nextAfterDiscount, settingsVatEnabled, settingsVatMode, settingsVatRate, settingsServiceFeeRate, settingsRoundingMode);
    await (supabase as any).from("bills").update({
      discount_amount: nextDiscountTotal,
      service_fee_amount: nextTotals.serviceFeeAmount,
      rounding_adjustment: nextTotals.roundingAdjustment,
      vat_amount: nextTotals.vatAmount,
      total: nextTotals.total,
    }).eq("id", currentBillId);
    setItemDiscOpen(false);
    await loadOrderState();
    toast.success(lang === "th" ? "ยกเลิกส่วนลดรายการแล้ว" : "Item discount removed");
  };
  const sentRounds = useMemo(() => {
    const grouped = new Map<number, Item[]>();
    for (const item of items) {
      if (item.status === "pending" || item.status === "voided" || !item.round_number) continue;
      const group = grouped.get(item.round_number) ?? [];
      group.push(item);
      grouped.set(item.round_number, group);
    }
    return [...grouped.entries()].sort(([a], [b]) => a - b).map(([number, roundItems]) => ({ number, items: roundItems }));
  }, [items]);
  const nextRoundNumber = Math.max(0, ...sentRounds.map((round) => round.number)) + 1;
  const displayItems = useMemo(() => [...liveItems].sort((a, b) => {
    const aRound = a.status === "pending" ? Number.MAX_SAFE_INTEGER : (a.round_number ?? 0);
    const bRound = b.status === "pending" ? Number.MAX_SAFE_INTEGER : (b.round_number ?? 0);
    return aRound - bRound || String(a.sent_at ?? a.id).localeCompare(String(b.sent_at ?? b.id));
  }), [liveItems]);

  const reprintRoundAtCounter = async (roundNumber: number) => {
    const round = sentRounds.find((entry) => entry.number === roundNumber);
    if (!round || reprintingRound !== null) return;
    setReprintingRound(roundNumber);
    try {
      const displayLabel = orderSource === "takeout" ? `Takeout ${orderNumber ?? ""}` : orderSource === "staff_meal" ? `Staff ${orderNumber ?? ""}` : tableCode;
      const lines = round.items.map((item) => ({
        name_th: `${item.is_takeout ? "[ TAKEOUT ] " : ""}${item.name_th}`,
        name_en: `${item.is_takeout ? "[ TAKEOUT ] " : ""}${item.name_en}`,
        name_my: `${item.is_takeout ? "[ TAKEOUT ] " : ""}${item.name_my}`,
        qty: item.qty,
        notes: item.notes,
        modifiers: (item.modifiers as Modifier[] | null) ?? null,
        set_config: item.set_config ?? null,
      }));
      await printCounter({
        kind: "order_ticket",
        table: displayLabel,
        source: round.items[0]?.round_source ?? "pos",
        order_type: roundNumber === 1 ? "new" : "added",
        sent_at: round.items[0]?.sent_at ?? new Date().toISOString(),
        round_number: roundNumber,
        reprint: true,
        ticket_type: "round_reprint",
        lines,
        language: "my",
        department: "COUNTER REPRINT",
        station: "COUNTER REPRINT",
        footer: "counter",
      } as CounterPrintPayload, { jobKey: `round-reprint:${orderId}:${roundNumber}:${crypto.randomUUID()}`, sourceType: "round_reprint", sourceId: orderId });
      toast.success(lang === "th" ? `พิมพ์รอบ ${roundNumber} ที่เคาน์เตอร์แล้ว` : `Round ${roundNumber} reprinted at counter`);
    } catch (error) {
      toast.error(localizeError(error, lang, "print"));
    } finally {
      setReprintingRound(null);
    }
  };

  const roundHeaderFor = (item: Item, index: number) => {
    const pending = item.status === "pending";
    const roundNumber = pending ? nextRoundNumber : item.round_number;
    const previous = displayItems[index - 1];
    const previousRound = previous ? (previous.status === "pending" ? nextRoundNumber : previous.round_number) : null;
    if (previousRound === roundNumber) return null;
    return (
      <div className="rounded-lg bg-muted px-3 py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="font-bold">{pending ? (lang === "th" ? `รอส่ง · รอบถัดไป ${roundNumber}` : `Pending · Next round ${roundNumber}`) : (lang === "th" ? `รอบ ${roundNumber}` : `Round ${roundNumber}`)}</div>
          {!pending && item.sent_at && (
            <div className="shrink-0 text-right font-semibold tabular-nums">
              {new Date(item.sent_at).toLocaleTimeString(lang === "th" ? "th-TH" : "en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" })}
            </div>
          )}
        </div>
        {!pending && roundNumber && (
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{(item.round_source ?? "pos").toUpperCase()}</span>
            <Button size="sm" variant="outline" onClick={() => reprintRoundAtCounter(roundNumber)} disabled={reprintingRound !== null}>
              <Printer className="h-3.5 w-3.5 mr-1" />
              {reprintingRound === roundNumber ? "..." : (lang === "th" ? "พิมพ์ซ้ำเคาน์เตอร์" : "Counter reprint")}
            </Button>
          </div>
        )}
      </div>
    );
  };

  // Bill preview must include a reward reserved from the customer QR before the
  // cashier enters the payment screen. This mirrors payment-screen totals so
  // the first paper bill brought to the table is already correct.
  const billAfterDiscount = Math.max(0, subtotal - itemDiscountTotal - reservedPointsDiscount);
  const { serviceFeeAmount: billServiceFeeAmount, vatAmount: billVatAmount, roundingAdjustment: billRoundingAdjustment, total: billTotal } = previewTotals(
    billAfterDiscount, settingsVatEnabled, settingsVatMode, settingsVatRate,
    settingsServiceFeeRate, settingsRoundingMode,
  );

  const printBillPreview = async () => {
    if (liveItems.length === 0) { toast.error(t("empty_order")); return; }
    await printCounter({
      kind: "receipt", table: tableCode, restaurant: restaurantName,
      logoUrl: receiptLogoUrl || undefined,
      items: liveItems.map((item) => {
        const discount = itemDiscounts.find((row) => row.order_item_id === item.id);
        return {
          ...item,
          discount_amount: discount?.amount ?? 0,
          discount_label: discount
            ? `${lang === "th" ? "ส่วนลดรายการ" : "Item discount"}${discount.reason ? `: ${discount.reason}` : ""}`
            : undefined,
        };
      }), total: billTotal,
      discountAmount: itemDiscountTotal,
      pointsDiscountAmount: reservedPointsDiscount,
      serviceFeeAmount: billServiceFeeAmount,
      roundingAdjustment: billRoundingAdjustment,
      vatAmount: settingsVatEnabled && settingsVatMode === "exclusive" ? billVatAmount : 0,
      vatRate: settingsVatRate,
      vat_mode: settingsVatMode, payments: [], language: lang,
    }, { sourceType: "bill_preview", sourceId: orderId });
    toast.success(t("ord_bill_sent"));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px] h-[calc(100vh-3.5rem)] min-h-0 overflow-hidden">
      {/* Menu */}
      <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain flex flex-col">
        {/* Page header — scrolls away */}
        <div className="flex items-center gap-3 px-4 pt-4 pb-2 flex-wrap">
          <Link to="/pos"><Button variant="ghost" size="sm"><ArrowLeft className="h-4 w-4 mr-1" />{t("back")}</Button></Link>
          {orderSource === "takeout" ? (
            <h1 className="text-xl font-bold flex items-center gap-2">
              <span className="text-blue-600 dark:text-blue-400">{t("takeout")}</span>
              {orderNumber && <span className="text-base font-mono bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded">{orderNumber}</span>}
            </h1>
          ) : orderSource === "staff_meal" ? (
            <h1 className="text-xl font-bold flex items-center gap-2">
              <span className="text-purple-600 dark:text-purple-400">{t("staff_meal")}</span>
              {orderNumber && <span className="text-base font-mono bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 px-2 py-0.5 rounded">{orderNumber}</span>}
              {staffDebtorName && <span className="text-base rounded bg-purple-50 px-2 py-0.5 text-purple-800">{staffDebtorName}</span>}
            </h1>
          ) : (
            <h1 className="text-xl font-bold flex items-center gap-2">
              {t("table")} {tableCode}
              {orderSource === "qr" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">
                  <Bell className="h-3 w-3" />QR
                </span>
              )}
            </h1>
          )}
          {(orderSource === "pos" || orderSource === "qr") && (
            <Button size="sm" variant="outline" onClick={openGuestDialog}>
              <Users className="h-4 w-4 mr-1" />{guestCount}
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            {(orderSource === "pos" || orderSource === "qr") && (
              <Button size="sm" variant="outline" onClick={openMoveTable}>
                <ArrowLeftRight className="h-4 w-4 mr-1" />{t("move_table")}
              </Button>
            )}
            <Button size="sm" variant="destructive" onClick={openCloseTable}>
              <X className="h-4 w-4 mr-1" />{t("close_table")}
            </Button>
          </div>
        </div>

        {/* MERI-style category grid: eight large choices per horizontally scrollable page. */}
        <div className="sticky top-0 z-10 shrink-0 border-b bg-background px-4 py-3 shadow-sm">
          <div
            className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2"
            onScroll={(event) => {
              const element = event.currentTarget;
              setCategoryPage(Math.round(element.scrollLeft / element.clientWidth));
            }}
          >
            {categoryPages.map((page, pageIndex) => (
              <div key={pageIndex} className="grid min-w-full grid-cols-4 grid-rows-2 gap-3 snap-start">
                {page.map((option, optionIndex) => {
                  const selectedCategory = activeCat === option.id;
                  const label = "category" in option ? categoryLabel(option.category, lang) : t("ord_all");
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setActiveCat(option.id)}
                      className={`h-[72px] min-w-0 rounded-lg border-2 px-5 text-left text-base font-semibold leading-snug shadow-sm transition-[background-color,border-color,box-shadow,transform] active:scale-[0.99] ${CATEGORY_BUTTON_STYLES[(pageIndex * 8 + optionIndex) % CATEGORY_BUTTON_STYLES.length]} ${selectedCategory ? "border-primary bg-primary/10 shadow-md ring-2 ring-primary/25" : ""}`}
                    >
                      <span className="line-clamp-2">{label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {categoryPages.length > 1 && (
            <div className="mt-1 flex justify-center gap-1.5" aria-hidden="true">
              {categoryPages.map((_, index) => (
                <span key={index} className={`h-1.5 rounded-full transition-all ${index === categoryPage ? "w-6 bg-primary" : "w-1.5 bg-muted-foreground/35"}`} />
              ))}
            </div>
          )}
        </div>

        {/* Menu — grouped into category sections (MERI-style header + count) */}
        <div className="p-4 space-y-6">
          {menuSections.map((sec) => (
            <section
              key={sec.cat.id}
              style={{ contentVisibility: "auto", containIntrinsicSize: "700px" }}
            >
              <div className="flex items-baseline gap-2 mb-3 border-b pb-1.5">
                <h2 className="text-lg font-bold leading-none">{categoryLabel(sec.cat, lang)}</h2>
                <span className="text-sm text-muted-foreground">({sec.items.length})</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                {sec.items.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => openMenu(m)}
                    className="text-left rounded-xl border bg-card hover:border-primary hover:shadow-md transition overflow-hidden focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <MenuCardImage src={m.image_url} alt={pickName(m, lang)} />
                    <div className="p-3">
                      <div className="font-medium leading-tight line-clamp-2">{pickName(m, lang)}</div>
                      <div className="text-xs text-muted-foreground mt-0.5 truncate">{lang === "th" ? m.name_en : m.name_th}</div>
                      {m.special_price != null ? (
                        <div className="mt-2 font-bold">
                          <span className="text-muted-foreground line-through mr-1.5 text-xs font-normal">{thb(m.price)}</span>
                          <span className="text-red-600 dark:text-red-400">{thb(m.special_price)}</span>
                        </div>
                      ) : (
                        <div className="mt-2 font-bold text-primary">{thb(m.price)}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Order panel */}
      <aside className="min-h-0 min-w-0 overflow-hidden border-l bg-card flex flex-col">
        <div className="flex min-h-16 items-center justify-between gap-2 border-b p-4">
          <h2 className="font-bold">{t("order")}</h2>
          {tableHasQrAlert && (
            <Button
              size="sm"
              variant="destructive"
              className="shrink-0 gap-1.5"
              onClick={acknowledgeQrAlert}
              title={
                lang === "th"
                  ? "ตรวจรายการ QR ที่เพิ่งเข้ามา แล้วกดรับทราบ"
                  : "Review the latest QR order, then mark it checked."
              }
            >
              <Bell className="h-4 w-4 animate-pulse" />
              {lang === "th" ? "QR ใหม่ · รับทราบ" : "New QR · Checked"}
            </Button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 space-y-3">
          {liveItems.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">{t("empty_order")}</p>}
          {displayItems.map((i, itemIndex) => {
            const roundHeader = roundHeaderFor(i, itemIndex);
            const sc = i.set_config as SetConfig | undefined | null;
            if (sc) {
              // SET ITEM
              return (
                <div key={i.id} className="space-y-2">
                  {roundHeader}
                  <div className="rounded-lg border-2 border-amber-200 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5 shrink-0" />
                        {lang === "th" ? i.name_th : i.name_en}
                      </div>
                      {i.is_takeout && <div className="mt-1 inline-flex rounded bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">TAKEOUT</div>}
                      <div className="mt-1.5 space-y-0.5 text-xs text-muted-foreground pl-5">
                        <div>🍽️ {sc.main.th}{lang === "en" ? ` (${sc.main.en})` : ""}</div>
                        {sc.sides.map((s, idx) => (
                          <div key={idx}>🥗 {s.th}{lang === "en" ? ` (${s.en})` : ""}</div>
                        ))}
                        {sc.drink && (
                          <div>🥤 {sc.drink.th}{lang === "en" ? ` (${sc.drink.en})` : ""} <span className="text-amber-600 font-semibold">{t("free")}</span></div>
                        )}
                        <div>🍚 {sc.rice === "rice" ? (lang === "th" ? "ข้าวสวย" : "Steamed Rice") : (lang === "th" ? "ข้าวต้ม" : "Porridge")}</div>
                      </div>
                      <div className="text-xs mt-1.5 pl-5">
                        <span className={`inline-block px-1.5 py-0.5 rounded ${i.status === "pending" ? "bg-warning/20 text-warning-foreground" : "bg-success/20 text-success-foreground"}`}>
                          {i.status === "pending" ? t("pending") : t("sent")}
                        </span>
                      </div>
                      {itemDiscounts.find((discount) => discount.order_item_id === i.id) && (
                        <div className="mt-1.5 ml-5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {lang === "th" ? "ส่วนลดรายการ" : "Item discount"} −{thb(itemDiscounts.find((discount) => discount.order_item_id === i.id)!.amount)}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold text-amber-700 dark:text-amber-300">{thb(Number(i.unit_price))}</div>
                    </div>
                  </div>
                  {i.status === "pending" && (
                    <div className="flex items-center justify-end gap-2 mt-2">
                      <Button size="sm" variant="outline" className="border-amber-400 text-amber-800" onClick={() => void openItemDiscount(i)}>
                        <Tag className="h-3 w-3 mr-1" />{lang === "th" ? "ลดราคา" : "Discount"}
                      </Button>
                      <Button size="sm" variant={i.is_takeout ? "default" : "outline"} className={i.is_takeout ? "bg-blue-600 hover:bg-blue-700" : ""} onClick={() => void toggleItemTakeout(i)}>
                        <ShoppingBag className="h-3 w-3 mr-1" />TAKEOUT
                      </Button>
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => requestVoid(i)}>
                        <Trash2 className="h-3 w-3 mr-1" />VOID
                      </Button>
                    </div>
                  )}
                  {i.status === "sent" && (
                    <div className="flex justify-end gap-2 mt-2">
                      <Button size="sm" variant="outline" className="border-amber-400 text-amber-800" onClick={() => void openItemDiscount(i)}>
                        <Tag className="h-3 w-3 mr-1" />{lang === "th" ? "ลดราคา" : "Discount"}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => requestVoid(i)}>
                        <Trash2 className="h-3 w-3 mr-1" />VOID
                      </Button>
                    </div>
                  )}
                  </div>
                </div>
              );
            }
            // --- regular item (original code preserved exactly) ---
            const mods = Array.isArray(i.modifiers) ? (i.modifiers as Modifier[]) : [];
            return (
              <div key={i.id} className="space-y-2">
                {roundHeader}
                <div className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{pickName(i, lang)}</div>
                    {i.is_takeout && <div className="mt-1 inline-flex rounded bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">TAKEOUT</div>}
                    {mods.length > 0 && (
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {mods.map((m) => {
                          const q = m.qty ?? 1;
                          return `+ ${m.option_name}${q > 1 ? ` ×${q}` : ""}${m.price > 0 ? ` (+${thb(m.price * q)})` : ""}`;
                        }).join(" · ")}
                      </div>
                    )}
                    {i.notes && <div className="text-xs text-muted-foreground">📝 {i.notes}</div>}
                    <div className="text-xs mt-1">
                      <span className={`inline-block px-1.5 py-0.5 rounded ${i.status === "pending" ? "bg-warning/20 text-warning-foreground" : "bg-success/20 text-success-foreground"}`}>
                        {i.status === "pending" ? t("pending") : t("sent")}
                      </span>
                    </div>
                    {itemDiscounts.find((discount) => discount.order_item_id === i.id) && (
                      <div className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                        {lang === "th" ? "ส่วนลดรายการ" : "Item discount"} −{thb(itemDiscounts.find((discount) => discount.order_item_id === i.id)!.amount)}
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-semibold">{thb(i.qty * Number(i.unit_price))}</div>
                    <div className="text-xs text-muted-foreground">{i.qty} × {thb(i.unit_price)}</div>
                  </div>
                </div>
                {i.status === "pending" && (
                  <div className="flex items-center gap-2 mt-2">
                    <Button size="sm" variant="outline" onClick={() => adjustQty(i, -1)}><Minus className="h-3 w-3" /></Button>
                    <span className="text-sm font-medium w-6 text-center">{i.qty}</span>
                    <Button size="sm" variant="outline" onClick={() => adjustQty(i, 1)}><Plus className="h-3 w-3" /></Button>
                    <Button size="sm" variant={i.is_takeout ? "default" : "outline"} className={i.is_takeout ? "bg-blue-600 hover:bg-blue-700" : ""} onClick={() => void toggleItemTakeout(i)}>
                      <ShoppingBag className="h-3 w-3 mr-1" />TAKEOUT
                    </Button>
                    <Button size="sm" variant="outline" className="border-amber-400 text-amber-800" onClick={() => void openItemDiscount(i)}>
                      <Tag className="h-3 w-3 mr-1" />{lang === "th" ? "ลดราคา" : "Discount"}
                    </Button>
                    <Button size="sm" variant="ghost" className="ml-auto text-destructive" onClick={() => requestVoid(i)}>
                      <Trash2 className="h-3 w-3 mr-1" />VOID
                    </Button>
                  </div>
                )}
                {i.status === "sent" && (
                  <div className="flex justify-end gap-2 mt-2">
                    <Button size="sm" variant="outline" className="border-amber-400 text-amber-800" onClick={() => void openItemDiscount(i)}>
                      <Tag className="h-3 w-3 mr-1" />{lang === "th" ? "ลดราคา" : "Discount"}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => requestVoid(i)}>
                      <Trash2 className="h-3 w-3 mr-1" />VOID
                    </Button>
                  </div>
                )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="border-t p-4 space-y-3">
          <div className="flex justify-between text-lg font-bold">
            <span>{t("subtotal")}</span><span>{thb(subtotal)}</span>
          </div>
          {itemDiscountTotal > 0 && (
            <div className="flex justify-between text-sm font-semibold text-amber-700 dark:text-amber-300">
              <span>{lang === "th" ? "ส่วนลดรายการ" : "Item discounts"}</span><span>−{thb(itemDiscountTotal)}</span>
            </div>
          )}
          <Button
            className={`w-full transition-all ${pendingCount > 0 ? "bg-amber-500 text-amber-950 shadow-lg ring-2 ring-amber-300 hover:bg-amber-600" : ""}`}
            size="lg"
            variant={pendingCount > 0 ? "default" : "secondary"}
            onClick={sendToKitchen}
            disabled={pendingCount === 0}
          >
            <ChefHat className="h-4 w-4 mr-2" />
            {t("send_to_kitchen")}{pendingCount > 0 ? ` (${pendingCount})` : ""}
          </Button>
          {(orderSource === "pos" || orderSource === "qr") ? (
            <div className="flex gap-3">
              <Button className="flex-1" size="lg" variant="outline" onClick={reprintTableQr}>
                <QrCode className="h-4 w-4 mr-2" />Print QR
              </Button>
              <Button className="flex-1" size="lg" variant="outline" onClick={() => setBillOpen(true)} disabled={liveItems.length === 0}>
                <Printer className="h-4 w-4 mr-2" />Print Bill
              </Button>
            </div>
          ) : (
            <Button className="w-full" size="lg" variant="outline" onClick={() => setBillOpen(true)} disabled={liveItems.length === 0}>
              <Printer className="h-4 w-4 mr-2" />Print Bill
            </Button>
          )}
          <Button className="w-full" size="lg" onClick={goToPayment}>
            <Receipt className="h-4 w-4 mr-2" />{t("go_to_payment")}
          </Button>
          {orderSource === "staff_meal" && staffDebtorName && (
            <div className="space-y-2 rounded-xl border border-purple-200 bg-purple-50/50 p-3">
              <Button className="w-full" variant="outline" size="lg" onClick={() => setStaffDiscountOpen(true)} disabled={liveItems.length === 0}>
                <Tag className="h-4 w-4 mr-2" />
                {staffDiscountValue > 0
                  ? `${lang === "th" ? "ส่วนลดพนักงาน" : "Staff discount"} · ${staffDiscountType === "percent" ? `${staffDiscountValue}%` : thb(staffDiscountValue)}`
                  : (lang === "th" ? "ใส่ส่วนลดพนักงาน" : "Apply staff discount")}
              </Button>
              {staffDiscountValue > 0 && (
                <div className="flex justify-between px-1 text-sm font-semibold text-purple-800">
                  <span>{lang === "th" ? "ยอดค้างหลังหักส่วนลด" : "Balance after discount"}</span>
                  <span>{thb(Math.max(0, subtotal - (staffDiscountType === "percent" ? Math.round(subtotal * staffDiscountValue) / 100 : Math.min(staffDiscountValue, subtotal))))}</span>
                </div>
              )}
              <Button className="w-full bg-purple-700 hover:bg-purple-800" size="lg" onClick={recordOnStaffTab} disabled={recordingStaffTab || liveItems.length === 0 || pendingCount > 0}>
                <Receipt className="h-4 w-4 mr-2" />
                {recordingStaffTab ? (lang === "th" ? "กำลังบันทึก…" : "Recording…") : (lang === "th" ? "บันทึกยอดค้างพนักงาน" : "Record discounted balance")}
              </Button>
            </div>
          )}
        </div>
      </aside>

      {/* Add item dialog */}
      <Dialog open={!!selected} onOpenChange={(o) => { if (!o) { setSelected(null); setAddonGroups([]); setSelectedAddons(new Map()); } }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{selected ? pickName(selected, lang) : ""}</DialogTitle></DialogHeader>
          {selected && (() => {
            const addonTotal = Array.from(selectedAddons.values()).reduce((s, a) => s + a.price, 0);
            const totalPrice = ((selected.special_price ?? selected.price) + addonTotal) * qty;
            return (
              <div className="space-y-4">
                <div>
                  <Label>{t("qty")}</Label>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={() => setQty(Math.max(1, qty - 1))}><Minus className="h-4 w-4" /></Button>
                    <div className="flex-1"><KeypadInput value={qty} onChange={(n) => setQty(Math.max(1, n))} title={t("qty")} display={(n) => String(n)} className="justify-center" /></div>
                    <Button variant="outline" onClick={() => setQty(qty + 1)}><Plus className="h-4 w-4" /></Button>
                  </div>
                </div>

                {/* ── Add-on groups ── */}
                {addonGroups.length > 0 && (
                  <div className="space-y-3">
                    <Label>{lang === "th" ? "ท็อปปิ้ง / เพิ่มเติม" : "Add-ons"}</Label>
                    {addonGroups.map((group) => {
                      const max = group.max_select ?? 1;
                      const inGroup = Array.from(selectedAddons.values()).filter((a) => a.group_id === group.id).length;
                      return (
                        <div key={group.id}>
                          <div className="flex items-center justify-between mb-1.5">
                            <p className="text-sm font-medium">{group.name}</p>
                            {max > 1 && (
                              <span className="text-xs text-muted-foreground">
                                {lang === "th" ? `เลือกได้ถึง ${max}` : `up to ${max}`}{inGroup > 0 ? ` · ${inGroup}/${max}` : ""}
                              </span>
                            )}
                          </div>
                          <div className="space-y-1.5">
                            {(group.addon_options ?? []).map((opt) => {
                              const selectedOpt = selectedAddons.has(opt.id);
                              const disabled = !selectedOpt && max > 1 && inGroup >= max;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => toggleAddon(group, opt)}
                                  disabled={disabled}
                                  className={`w-full flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors
                                    ${selectedOpt ? "border-primary bg-primary/5 font-medium" : disabled ? "opacity-40 cursor-not-allowed" : "hover:bg-muted/50"}`}
                                >
                                  <span className={`h-5 w-5 rounded-md border-2 shrink-0 flex items-center justify-center
                                    ${selectedOpt ? "border-primary bg-primary" : "border-muted-foreground/50"}`}>
                                    {selectedOpt && <Check className="h-3 w-3 text-white" />}
                                  </span>
                                  <span className="flex-1">{opt.name}</span>
                                  {opt.price > 0 && <span className="text-muted-foreground shrink-0">+{thb(opt.price)}</span>}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div>
                  <Label>{t("notes")}</Label>
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ไม่เผ็ด, no spicy…" />
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => { setSelected(null); setAddonGroups([]); setSelectedAddons(new Map()); }}>{t("cancel")}</Button>
                  <Button onClick={addToOrder}>{t("add_to_order")} · {thb(totalPrice)}</Button>
                </DialogFooter>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Void dialog */}
      <Dialog open={!!voidItem} onOpenChange={(o) => !o && closeVoidDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-warning" />{t("void")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{voidItem ? pickName(voidItem, lang) : ""}</p>
            <Label>{t("void_reason")}</Label>
            <div className="flex flex-col gap-2">
              {VOID_PRESETS.map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  variant={voidPreset === p.key ? "default" : "outline"}
                  size="sm"
                  className="justify-start"
                  onClick={() => {
                    setVoidPreset(p.key);
                    if (p.key !== "void_reason_other") setVoidReason(t(p.key));
                    else setVoidReason("");
                  }}
                >
                  {t(p.key)}
                </Button>
              ))}
            </div>
            {voidPreset === "void_reason_other" && (
              <Textarea
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder={lang === "th" ? "ระบุเหตุผล…" : "Enter reason…"}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeVoidDialog}>{t("cancel")}</Button>
            <Button variant="destructive" onClick={performVoid} disabled={!voidReason.trim()}>{t("confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close table dialog — reason required when there are unpaid items */}
      <Dialog open={closeTableOpen} onOpenChange={(o) => { if (!o) { setCloseReason(""); setClosePreset(""); } setCloseTableOpen(o); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {t("close_table")} — {tableCode}
            </DialogTitle>
          </DialogHeader>

          {liveItems.length > 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {lang === "th"
                  ? `มีรายการที่ยังไม่ชำระ ${liveItems.length} รายการ กรุณาระบุเหตุผลที่ปิดโต๊ะ`
                  : `${liveItems.length} unpaid item${liveItems.length > 1 ? "s" : ""}. Please select a reason.`}
              </p>
              <div className="flex flex-col gap-2">
                {CLOSE_PRESETS.map((p) => (
                  <Button
                    key={p.key}
                    type="button"
                    variant={closePreset === p.key ? "default" : "outline"}
                    size="sm"
                    className="justify-start"
                    onClick={() => {
                      setClosePreset(p.key);
                      if (p.key !== "close_other") setCloseReason(lang === "th" ? p.th : p.en);
                      else setCloseReason("");
                    }}
                  >
                    {lang === "th" ? p.th : p.en}
                  </Button>
                ))}
              </div>
              {closePreset === "close_other" && (
                <Textarea
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  placeholder={lang === "th" ? "ระบุเหตุผล…" : "Enter reason…"}
                  className="mt-1"
                />
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {lang === "th"
                ? `ยืนยันปิดโต๊ะ ${tableCode}? โต๊ะจะว่างทันที`
                : `Close table ${tableCode}? The table will be freed immediately.`}
            </p>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => { setCloseReason(""); setClosePreset(""); setCloseTableOpen(false); }}>
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={doCloseTable}
              disabled={liveItems.length > 0 && !closeReason.trim()}
            >
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Move table dialog */}
      <Dialog open={moveTableOpen} onOpenChange={setMoveTableOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("move_table")} — {lang === "th" ? "เลือกโต๊ะที่ว่าง" : "Select an available table"}</DialogTitle>
          </DialogHeader>
          {availableTables.length === 0 ? (
            <p className="text-center text-muted-foreground py-6">{lang === "th" ? "ไม่มีโต๊ะว่าง" : "No available tables"}</p>
          ) : (
            <div className="grid grid-cols-4 gap-2 py-2">
              {availableTables.map((tbl) => (
                <Button key={tbl.id} variant="outline" className="h-14 text-base font-bold" onClick={() => doMoveTable(tbl.id)}>
                  {tableLabel(tbl.code)}
                </Button>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setMoveTableOpen(false)}>{t("cancel")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={guestDialogOpen} onOpenChange={setGuestDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{lang === "th" ? "แก้จำนวนลูกค้า" : "Change guest count"}</DialogTitle>
          </DialogHeader>
          <div className="flex items-center justify-center gap-5 py-6">
            <Button size="lg" variant="outline" onClick={() => setGuestDraft((value) => Math.max(1, value - 1))} disabled={guestDraft <= 1}>
              <Minus className="h-6 w-6" />
            </Button>
            <div className="min-w-20 text-center text-4xl font-bold tabular-nums">{guestDraft}</div>
            <Button size="lg" variant="outline" onClick={() => setGuestDraft((value) => Math.min(30, value + 1))} disabled={guestDraft >= 30}>
              <Plus className="h-6 w-6" />
            </Button>
          </div>
          <p className="text-center text-sm text-muted-foreground">
            {lang === "th" ? "QR เดิมยังใช้ได้ ไม่ต้องพิมพ์ใหม่" : "The existing QR remains valid; no reprint is needed."}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGuestDialogOpen(false)}>{t("cancel")}</Button>
            <Button onClick={saveGuestCount} disabled={savingGuests || guestDraft < 1}>
              {savingGuests ? "…" : (lang === "th" ? "บันทึก" : "Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bill preview dialog */}
      <Dialog open={billOpen} onOpenChange={setBillOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-center">{restaurantName || "Restaurant"}</DialogTitle>
          </DialogHeader>
          <p className="text-center text-sm text-muted-foreground -mt-2">
            {orderSource === "takeout" ? `${t("takeout")} · ${orderNumber ?? ""}` : orderSource === "staff_meal" ? `${t("staff_meal")} · ${orderNumber ?? ""}` : `${t("table")} ${tableCode}`}
            {" · "}{new Date().toLocaleString(lang === "th" ? "th-TH" : "en-US", { timeZone: "Asia/Bangkok" })}
          </p>
          <div className="space-y-1 max-h-56 overflow-y-auto text-sm border rounded-lg p-3 bg-muted/30">
            {liveItems.map((i) => (
              <div key={i.id}>
                <div className="flex justify-between">
                  <span className="truncate mr-2">{pickName(i, lang)} <span className="text-muted-foreground">×{i.qty}</span></span>
                  <span className="shrink-0 tabular-nums">{thb(i.qty * Number(i.unit_price))}</span>
                </div>
                {itemDiscounts.find((discount) => discount.order_item_id === i.id) && (
                  <div className="flex justify-between pl-3 text-xs font-medium text-amber-700">
                    <span>{lang === "th" ? "ส่วนลดรายการ" : "Item discount"}</span>
                    <span>−{thb(itemDiscounts.find((discount) => discount.order_item_id === i.id)!.amount)}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>{t("subtotal")}</span><span className="tabular-nums">{thb(subtotal)}</span>
            </div>
            {reservedPointsDiscount > 0 && (
              <div className="flex justify-between text-green-700 font-medium">
                <span>{reservedPoints.toLocaleString()} points</span><span className="tabular-nums">−{thb(reservedPointsDiscount)}</span>
              </div>
            )}
            {itemDiscountTotal > 0 && (
              <div className="flex justify-between text-amber-700 font-medium">
                <span>{lang === "th" ? "ส่วนลดรายการรวม" : "Item discounts"}</span><span className="tabular-nums">−{thb(itemDiscountTotal)}</span>
              </div>
            )}
            {billServiceFeeAmount > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Service {settingsServiceFeeRate}%</span><span className="tabular-nums">{thb(billServiceFeeAmount)}</span>
              </div>
            )}
            {settingsVatEnabled && settingsVatMode === "exclusive" && billVatAmount > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>VAT {settingsVatRate}%</span><span className="tabular-nums">{thb(billVatAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-xl font-bold border-t pt-2 mt-1">
              <span>{t("total")}</span><span className="tabular-nums">{thb(billTotal)}</span>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" className="flex-1" onClick={() => { setBillOpen(false); setCustomerViewOpen(true); }}>
              <Eye className="h-4 w-4 mr-1" />Show Customer
            </Button>
            <Button className="flex-1" onClick={() => { printBillPreview(); setBillOpen(false); }}>
              <Printer className="h-4 w-4 mr-1" />Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Apply a discount before printing the bill for the customer. */}
      <Dialog open={itemDiscOpen} onOpenChange={setItemDiscOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Tag className="h-4 w-4" />{lang === "th" ? "ลดราคาเฉพาะรายการ" : "Item discount"}
            </DialogTitle>
          </DialogHeader>
          {selectedItemForDiscount && (
            <div className="space-y-3">
              <div className="rounded-lg border bg-muted/40 p-3">
                <div className="font-semibold">{pickName(selectedItemForDiscount, lang)}</div>
                <div className="text-xs text-muted-foreground">{selectedItemForDiscount.qty} × {thb(selectedItemForDiscount.unit_price)}</div>
              </div>

              {selectedItemForDiscount.qty > 1 && (
                <div>
                  <Label>{lang === "th" ? "จำนวนที่ลดราคา" : "Discount quantity"}</Label>
                  <div className="grid grid-cols-4 gap-2 mt-1">
                    {Array.from({ length: selectedItemForDiscount.qty }, (_, index) => index + 1).map((value) => (
                      <Button key={value} type="button" variant={itemDiscQty === value ? "default" : "outline"} onClick={() => setItemDiscQty(value)}>{value}</Button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant={itemDiscType === "percent" ? "default" : "outline"} onClick={() => { setItemDiscType("percent"); setItemDiscValue(0); }}>%</Button>
                <Button type="button" variant={itemDiscType === "fixed" ? "default" : "outline"} onClick={() => { setItemDiscType("fixed"); setItemDiscValue(0); }}>฿</Button>
              </div>

              <KeypadInput
                value={itemDiscValue}
                onChange={(value) => setItemDiscValue(itemDiscType === "percent" ? Math.min(100, value) : value)}
                title={itemDiscType === "percent" ? (lang === "th" ? "เปอร์เซ็นต์ส่วนลด" : "Discount percent") : (lang === "th" ? "จำนวนเงินส่วนลด" : "Discount amount")}
                display={itemDiscType === "percent" ? (value) => `${value}%` : undefined}
                placeholder="0"
              />

              {itemDiscType === "percent" && (
                <div className="flex gap-1.5 flex-wrap">
                  {[5, 10, 15, 20, 25, 30, 50].map((value) => (
                    <Button key={value} size="sm" type="button" variant={itemDiscValue === value ? "default" : "outline"} onClick={() => setItemDiscValue(value)}>{value}%</Button>
                  ))}
                </div>
              )}

              <div>
                <Label>{lang === "th" ? "เหตุผล (ไม่บังคับ)" : "Reason (optional)"}</Label>
                <Input className="mt-1" value={itemDiscReason} onChange={(event) => setItemDiscReason(event.target.value)} placeholder={lang === "th" ? "เช่น โปรวันนี้ / ระบายสต็อก" : "e.g. Today only / stock clearance"} />
              </div>

              {itemDiscPreviewAmount > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-center dark:bg-amber-950/30">
                  <div className="text-xs text-muted-foreground">{lang === "th" ? "ส่วนลดรายการนี้" : "This item discount"}</div>
                  <div className="text-2xl font-black text-amber-700 dark:text-amber-300">−{thb(itemDiscPreviewAmount)}</div>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-2">
            {itemDiscounts.some((discount) => discount.order_item_id === itemDiscItemId) && (
              <Button variant="destructive" onClick={() => void removeItemDiscount()}>{lang === "th" ? "ลบส่วนลด" : "Remove"}</Button>
            )}
            <Button variant="outline" onClick={() => setItemDiscOpen(false)}>{t("cancel")}</Button>
            <Button onClick={() => void saveItemDiscount()} disabled={itemDiscPreviewAmount <= 0}>{lang === "th" ? "ใช้ส่วนลด" : "Apply"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={staffDiscountOpen} onOpenChange={setStaffDiscountOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{lang === "th" ? "ส่วนลดพนักงาน" : "Staff discount"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant={staffDiscountType === "percent" ? "default" : "outline"} onClick={() => { setStaffDiscountType("percent"); setStaffDiscountValue(0); }}>%</Button>
              <Button type="button" variant={staffDiscountType === "fixed" ? "default" : "outline"} onClick={() => { setStaffDiscountType("fixed"); setStaffDiscountValue(0); }}>฿</Button>
            </div>
            <div>
              <Label>{staffDiscountType === "percent" ? (lang === "th" ? "เปอร์เซ็นต์ส่วนลด" : "Discount percent") : (lang === "th" ? "จำนวนเงินส่วนลด" : "Discount amount")}</Label>
              <KeypadInput
                value={staffDiscountValue}
                onChange={(value) => setStaffDiscountValue(staffDiscountType === "percent" ? Math.min(100, value) : Math.min(subtotal, value))}
                title={lang === "th" ? "ใส่ส่วนลด" : "Enter discount"}
                display={(value) => staffDiscountType === "percent" ? `${value}%` : thb(value)}
                decimal
              />
            </div>
            <div className="rounded-lg bg-muted p-3 text-sm">
              <div className="flex justify-between"><span>{t("subtotal")}</span><span>{thb(subtotal)}</span></div>
              <div className="mt-1 flex justify-between font-bold text-purple-700"><span>{lang === "th" ? "ยอดค้าง" : "Balance due"}</span><span>{thb(Math.max(0, subtotal - (staffDiscountType === "percent" ? Math.round(subtotal * staffDiscountValue) / 100 : Math.min(staffDiscountValue, subtotal))))}</span></div>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => { setStaffDiscountValue(0); setStaffDiscountOpen(false); }}>{lang === "th" ? "ไม่ใช้ส่วนลด" : "No discount"}</Button>
            <Button onClick={() => setStaffDiscountOpen(false)}>{lang === "th" ? "ใช้ส่วนลด" : "Apply"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Customer-facing full-screen bill view */}
      {customerViewOpen && (
        <div
          className="fixed inset-0 z-50 bg-background flex flex-col items-center justify-center p-8 cursor-pointer select-none"
          onClick={() => setCustomerViewOpen(false)}
        >
          <p className="text-base text-muted-foreground">{restaurantName}</p>
          <p className="text-3xl font-bold mt-1 mb-8">
            {orderSource === "takeout" ? `${t("takeout")} · ${orderNumber ?? ""}` : orderSource === "staff_meal" ? `${t("staff_meal")} · ${orderNumber ?? ""}` : `${t("table")} ${tableCode}`}
          </p>
          <div className="w-full max-w-xs space-y-2 mb-8">
            {liveItems.map((i) => (
              <div key={i.id}>
                <div className="flex justify-between text-lg">
                  <span className="truncate mr-2">{pickName(i, lang)} <span className="text-muted-foreground text-base">×{i.qty}</span></span>
                  <span className="shrink-0 tabular-nums">{thb(i.qty * Number(i.unit_price))}</span>
                </div>
                {itemDiscounts.find((discount) => discount.order_item_id === i.id) && (
                  <div className="flex justify-between pl-4 text-base font-semibold text-amber-700">
                    <span>{lang === "th" ? "ส่วนลดรายการ" : "Item discount"}</span>
                    <span>−{thb(itemDiscounts.find((discount) => discount.order_item_id === i.id)!.amount)}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
          {itemDiscountTotal > 0 && (
            <p className="text-amber-700 text-lg mb-1">{lang === "th" ? "ส่วนลดรายการรวม" : "Item discounts"}: −{thb(itemDiscountTotal)}</p>
          )}
          {reservedPointsDiscount > 0 && (
            <p className="text-green-700 text-lg mb-1">{reservedPoints.toLocaleString()} points: −{thb(reservedPointsDiscount)}</p>
          )}
          {settingsVatEnabled && settingsVatMode === "exclusive" && billVatAmount > 0 && (
            <p className="text-muted-foreground text-lg mb-1">VAT {settingsVatRate}%: {thb(billVatAmount)}</p>
          )}
          <div className="border-t w-full max-w-xs pt-6 text-center">
            <p className="text-muted-foreground text-lg">{t("total")}</p>
            <p className="text-8xl font-black mt-2 tabular-nums">{thb(billTotal)}</p>
          </div>
          <p className="text-sm text-muted-foreground mt-16 animate-pulse">{t("tap_to_close")}</p>
        </div>
      )}

      <SetMenuDialog
        key={selectedSet?.id}
        setDef={selectedSet}
        onClose={() => setSelectedSet(null)}
        onConfirm={addSetToOrder}
      />
    </div>
  );
}
