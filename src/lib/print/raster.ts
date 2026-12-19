import { bkkParts } from "@/lib/bkk-time";
import { printBurmeseEnabled } from "@/lib/print/print-prefs";
/**
 * Image-based ESC/POS composer — renders the whole receipt / kitchen ticket onto
 * an offscreen canvas, then thresholds it to 1-bit and emits it as an ESC/POS
 * raster image (GS v 0). This is what lets THAI and BURMESE menu names, the logo,
 * and large fonts print exactly as laid out — the 80mm thermal printers have no
 * Thai/Myanmar code page, so a text-only ESC/POS stream would drop those scripts.
 *
 * This is the TypeScript port of the proven Android renderer (lonmoh-print-bridge
 * Renderer.kt, sizes tuned to MERI×1.20). The byte stream it produces is handed to
 * the native PosPrinter plugin as a dumb transport (TCP / USB / SUNMI), so a
 * receipt printed straight from the APK matches one the print bridge renders.
 *
 * Runs in the WebView (the APK) where <canvas>, fetch, and the bundled Thai/Burmese
 * fonts are all available.
 */

const WIDTH = 576; // 80mm printable @ 203dpi = 576 dots
const PAD_X = 18;
const CONTENT_W = WIDTH - PAD_X * 2;

const INIT = [0x1b, 0x40];
const CUT = [0x1d, 0x56, 0x42, 0x05]; // partial cut + feed
const BEEP = [0x1b, 0x42, 0x01, 0x03]; // one short kitchen-printer buzzer
const ALIGN_CENTER = [0x1b, 0x61, 0x01];

/**
 * Append generated printer bytes without spreading them into function arguments.
 *
 * Rasterised tickets can contain hundreds of thousands of bytes. Using
 * `array.push(...raster)` turns every byte into a separate JavaScript argument
 * and overflows the SUNMI WebView call stack on long orders/reprints.
 */
function appendBytes(target: number[], bytes: Iterable<number>) {
  for (const byte of bytes) target.push(byte);
}

// Font stack: Latin first (Inter), then Thai, then Myanmar — the browser falls back
// per-glyph so a single mixed-script line renders correctly, like Android's Paint.
const FAMILY = `"Inter", "Noto Sans Thai", "Padauk", sans-serif`;
function fontStr(size: number, bold: boolean): string {
  return `${bold ? "bold " : ""}${size}px ${FAMILY}`;
}

// sizes = MERI baseline × 1.20 (owner picked 120% in the size tuner)
const SIZE = {
  norm: 34,
  bold: 34,
  small: 28,
  big: 48, // restaurant name / kitchen table no.
  xl: 58, // net total
  item: 41, // kitchen menu item (Thai)
  myBold: 40, // Burmese line under it
  setTitle: 48,
  setLabel: 28,
  setDish: 38,
  setEnglish: 27,
  addonLabel: 31,
  addon: 36,
  addonPlus: 54,
} as const;

type Style = { size: number; bold: boolean };
const S = {
  norm: { size: SIZE.norm, bold: false } as Style,
  bold: { size: SIZE.bold, bold: true } as Style,
  small: { size: SIZE.small, bold: false } as Style,
  big: { size: SIZE.big, bold: true } as Style,
  xl: { size: SIZE.xl, bold: true } as Style,
  item: { size: SIZE.item, bold: true } as Style,
  myBold: { size: SIZE.myBold, bold: true } as Style,
  setTitle: { size: SIZE.setTitle, bold: true } as Style,
  setLabel: { size: SIZE.setLabel, bold: true } as Style,
  setDish: { size: SIZE.setDish, bold: true } as Style,
  setEnglish: { size: SIZE.setEnglish, bold: false } as Style,
  addonLabel: { size: SIZE.addonLabel, bold: true } as Style,
  addon: { size: SIZE.addon, bold: false } as Style,
  addonPlus: { size: SIZE.addonPlus, bold: true } as Style,
};

type Align = "left" | "center" | "right";

// ── Payload shapes (mirror print_jobs.payload written by the POS) ─────────────

export type ReceiptItem = { name_en?: string; name_th?: string; qty: number; unit_price: number; discount_amount?: number; discount_label?: string };
export type ReceiptPayload = {
  kind: "receipt";
  restaurant?: string;
  logoUrl?: string;
  promo?: string;
  address?: string;
  invoice_no?: string;
  document_title?: string;
  seller_legal_name_en?: string;
  seller_tax_id?: string;
  seller_branch?: string;
  customer_name?: string;
  customer_address?: string;
  customer_tax_id?: string;
  customer_branch?: string;
  table?: string;
  items?: ReceiptItem[];
  discountAmount?: number;
  memberDiscountAmount?: number;
  pointsDiscountAmount?: number;
  serviceFeeAmount?: number;
  vatAmount?: number;
  vatRate?: number;
  roundingAdjustment?: number;
  total: number;
  payments?: {
    method: "cash" | "qr" | "gov_qr" | string;
    amount: number;
    cash_received?: number;
    change_due?: number;
  }[];
  loyaltyClaimUrl?: string;
  loyaltyEarnPoints?: number;
};

export type KitchenLine = {
  qty: number;
  name_en?: string;
  name_th?: string;
  name_my?: string;
  notes?: string | null;
  zoneLabel?: string | null;
  modifiers?: { option_name?: string; qty?: number; price?: number }[];
  set_config?: {
    main?: { th?: string; en?: string } | null;
    sides?: { th?: string; en?: string }[] | null;
    drink?: { th?: string; en?: string } | null;
    rice?: "rice" | "porridge" | string;
  } | null;
};
export type KitchenPayload = {
  kind: "order_ticket";
  table?: string;
  sent_at?: string;
  order_no?: string;
  waiter?: string;
  order_type?: "added" | "new" | string;
  source?: "qr" | "pos" | string;
  round_number?: number;
  reprint?: boolean;
  ticket_type?: "kitchen" | "kitchen_check" | "front" | string;
  route_version?: number;
  department?: string;
  station?: string;
  footer?: "kitchen" | "counter";
  alert_beep?: boolean;
  lines?: KitchenLine[];
};

export type TableQrPayload = {
  kind: "table_qr";
  table?: string;
  url: string;
  restaurant?: string;
  guests?: number;
};

export type ReportPayload = {
  kind: "report";
  restaurant?: string;
  report_type: "X" | "Z" | "OPEN" | "SALES";
  business_day: string;
  printed_at?: string;
  operator_name?: string;
  sections: {
    title: string;
    rows: { label: string; value: string; bold?: boolean; indent?: boolean }[];
  }[];
};

export type PrintPayload = ReceiptPayload | KitchenPayload | TableQrPayload | ReportPayload;

// ── formatting ────────────────────────────────────────────────────────────────

function money(n: number): string {
  return (Number(n) || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
function two(n: number): string {
  return String(n).padStart(2, "0");
}
function fmtDate(d: Date): string {
  const p = bkkParts(d);
  return `${p.d}/${p.m}/${p.y}`;
}
function fmtTime(d: Date): string {
  return bkkParts(d).time;
}
function fmtBusinessDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : day;
}

// ── font readiness ────────────────────────────────────────────────────────────
// Canvas draws with whatever is loaded at call time and never triggers a font
// load itself, so make sure the faces we measure/draw with are ready first.
let fontsReady: Promise<void> | null = null;
function ensureFonts(): Promise<void> {
  if (fontsReady) return fontsReady;
  const fonts = (document as any).fonts;
  if (!fonts?.load) return (fontsReady = Promise.resolve());
  fontsReady = Promise.all([
    fonts.load(`${SIZE.norm}px "Noto Sans Thai"`, "ก"),
    fonts.load(`bold ${SIZE.norm}px "Noto Sans Thai"`, "ก"),
    fonts.load(`bold ${SIZE.big}px "Noto Sans Thai"`, "ก"),
    fonts.load(`bold ${SIZE.myBold}px "Padauk"`, "မ"),
    fonts.load(`${SIZE.norm}px "Inter"`),
    fonts.load(`bold ${SIZE.xl}px "Inter"`),
  ])
    .then(() => undefined)
    .catch(() => undefined);
  return fontsReady;
}

// ── layout engine ─────────────────────────────────────────────────────────────

type Op = (ctx: CanvasRenderingContext2D) => void;

class Doc {
  private ops: Op[] = [];
  private m: CanvasRenderingContext2D;
  y: number;

  constructor(topPad = 16) {
    this.y = topPad;
    const c = document.createElement("canvas");
    this.m = c.getContext("2d")!;
  }

  private setFont(s: Style) {
    this.m.font = fontStr(s.size, s.bold);
  }

  private metrics(s: Style): { asc: number; desc: number; lh: number } {
    this.setFont(s);
    const tm = this.m.measureText("Xกႜ");
    const asc = tm.fontBoundingBoxAscent ?? tm.actualBoundingBoxAscent ?? s.size * 0.8;
    const desc = tm.fontBoundingBoxDescent ?? tm.actualBoundingBoxDescent ?? s.size * 0.25;
    return { asc, desc, lh: asc + desc + 5 };
  }

  private measure(text: string, s: Style): number {
    this.setFont(s);
    return this.m.measureText(text).width;
  }

  private wrap(text: string, s: Style, maxW: number): string[] {
    const out: string[] = [];
    for (const para of String(text).split("\n")) {
      if (para === "") {
        out.push("");
        continue;
      }
      let cur = "";
      for (const w of para.split(" ")) {
        const cand = cur === "" ? w : `${cur} ${w}`;
        if (this.measure(cand, s) <= maxW) {
          cur = cand;
        } else {
          if (cur !== "") {
            out.push(cur);
            cur = "";
          }
          if (this.measure(w, s) <= maxW) {
            cur = w;
          } else {
            let chunk = "";
            for (const ch of w) {
              if (this.measure(chunk + ch, s) <= maxW) chunk += ch;
              else {
                if (chunk !== "") out.push(chunk);
                chunk = ch;
              }
            }
            cur = chunk;
          }
        }
      }
      out.push(cur);
    }
    return out;
  }

  feed(px: number) {
    this.y += px;
  }

  text(str: string, s: Style, align: Align = "left") {
    const { asc, lh } = this.metrics(s);
    const x = align === "left" ? PAD_X : align === "center" ? WIDTH / 2 : WIDTH - PAD_X;
    for (const ln of this.wrap(str, s, CONTENT_W)) {
      const baseline = this.y + asc;
      this.ops.push((ctx) => {
        ctx.font = fontStr(s.size, s.bold);
        ctx.textAlign = align;
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = "#000";
        ctx.fillText(ln, x, baseline);
      });
      this.y += lh;
    }
  }

  textIndented(str: string, s: Style, indentPx: number) {
    const { asc, lh } = this.metrics(s);
    const maxW = Math.max(40, CONTENT_W - indentPx);
    for (const ln of this.wrap(str, s, maxW)) {
      const baseline = this.y + asc;
      this.ops.push((ctx) => {
        ctx.font = fontStr(s.size, s.bold);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = "#000";
        ctx.fillText(ln, PAD_X + indentPx, baseline);
      });
      this.y += lh;
    }
  }

  /** Bold kitchen add-on with a large plus and a price kept at the far right. */
  addon(text: string, right: string) {
    const plus = "+";
    const plusMetrics = this.metrics(S.addonPlus);
    const textMetrics = this.metrics(S.addon);
    const plusW = this.measure(plus, S.addonPlus);
    const rightW = right ? this.measure(right, S.addon) : 0;
    const textX = PAD_X + plusW + 14;
    const maxTextW = Math.max(80, WIDTH - PAD_X - textX - (rightW ? rightW + 14 : 0));
    const lines = this.wrap(text, S.addon, maxTextW);

    lines.forEach((line, index) => {
      const top = this.y;
      this.ops.push((ctx) => {
        ctx.fillStyle = "#000";
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        if (index === 0) {
          ctx.font = fontStr(S.addonPlus.size, S.addonPlus.bold);
          ctx.fillText(plus, PAD_X, top + plusMetrics.asc);
        }
        ctx.font = fontStr(S.addon.size, S.addon.bold);
        ctx.fillText(line, textX, top + textMetrics.asc);
        if (index === 0 && right) {
          ctx.textAlign = "right";
          ctx.fillText(right, WIDTH - PAD_X, top + textMetrics.asc);
        }
      });
      this.y += index === 0
        ? Math.max(plusMetrics.lh, textMetrics.lh)
        : textMetrics.lh;
    });
  }

  row(left: string, right: string, s: Style, indentPx = 0) {
    const { asc, lh } = this.metrics(s);
    const rightW = this.measure(right, s);
    const maxLeftW = Math.max(40, CONTENT_W - rightW - 14 - indentPx);
    const lines = this.wrap(left, s, maxLeftW);
    lines.forEach((ln, i) => {
      const baseline = this.y + asc;
      this.ops.push((ctx) => {
        ctx.font = fontStr(s.size, s.bold);
        ctx.fillStyle = "#000";
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        ctx.fillText(ln, PAD_X + indentPx, baseline);
        if (i === 0) {
          ctx.textAlign = "right";
          ctx.fillText(right, WIDTH - PAD_X, baseline);
        }
      });
      this.y += lh;
    });
  }

  /** Customer item row with a hanging indent for wrapped menu names. */
  receiptItem(qty: number, name: string, right: string, s: Style) {
    const qtyText = `${qty}x`;
    const gap = 14;
    const qtyW = this.measure(qtyText, s);
    const rightW = this.measure(right, s);
    const nameX = PAD_X + qtyW + gap;
    const maxNameW = Math.max(60, CONTENT_W - qtyW - gap - rightW - gap);
    const lines = this.wrap(name, s, maxNameW);
    const { asc, lh } = this.metrics(s);

    lines.forEach((line, index) => {
      const baseline = this.y + asc;
      this.ops.push((ctx) => {
        ctx.font = fontStr(s.size, s.bold);
        ctx.fillStyle = "#000";
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        if (index === 0) ctx.fillText(qtyText, PAD_X, baseline);
        ctx.fillText(line, nameX, baseline);
        if (index === 0) {
          ctx.textAlign = "right";
          ctx.fillText(right, WIDTH - PAD_X, baseline);
        }
      });
      this.y += lh;
    });
  }

  rule(solid = false) {
    this.y += 6;
    const yy = this.y;
    this.ops.push((ctx) => {
      ctx.strokeStyle = "#000";
      ctx.lineWidth = solid ? 3 : 1.5;
      if (solid) {
        ctx.beginPath();
        ctx.moveTo(PAD_X, yy);
        ctx.lineTo(WIDTH - PAD_X, yy);
        ctx.stroke();
      } else {
        let x = PAD_X;
        ctx.beginPath();
        while (x < WIDTH - PAD_X) {
          ctx.moveTo(x, yy);
          ctx.lineTo(x + 6, yy);
          x += 12;
        }
        ctx.stroke();
      }
    });
    this.y += 12;
  }

  logo(bmp: CanvasImageSource, w: number, h: number) {
    const targetW = 280;
    const scale = targetW / w;
    const hh = h * scale;
    const left = (WIDTH - targetW) / 2;
    const top = this.y;
    this.ops.push((ctx) => {
      ctx.drawImage(bmp, left, top, targetW, hh);
    });
    this.y += hh + 10;
  }

  /** Render everything to a 1-bit ESC/POS raster (GS v 0), sent in horizontal bands. */
  toRaster(): number[] {
    const h = Math.max(40, Math.ceil(this.y + 20));
    const c = document.createElement("canvas");
    c.width = WIDTH;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, WIDTH, h);
    for (const op of this.ops) op(ctx);
    const px = ctx.getImageData(0, 0, WIDTH, h).data;

    const bytesPerRow = (WIDTH + 7) >> 3;
    const out: number[] = [];
    const band = 128;
    for (let y0 = 0; y0 < h; y0 += band) {
      const rows = Math.min(band, h - y0);
      out.push(
        0x1d,
        0x76,
        0x30,
        0x00,
        bytesPerRow & 0xff,
        (bytesPerRow >> 8) & 0xff,
        rows & 0xff,
        (rows >> 8) & 0xff,
      );
      for (let row = 0; row < rows; row++) {
        for (let bx = 0; bx < bytesPerRow; bx++) {
          let b = 0;
          for (let bit = 0; bit < 8; bit++) {
            const x = bx * 8 + bit;
            if (x < WIDTH) {
              const idx = ((y0 + row) * WIDTH + x) * 4;
              const a = px[idx + 3];
              const lum = (px[idx] * 299 + px[idx + 1] * 587 + px[idx + 2] * 114) / 1000;
              if (a > 128 && lum < 128) b |= 0x80 >> bit;
            }
          }
          out.push(b);
        }
      }
    }
    return out;
  }

  /** Legacy ESC * 24-dot bitmap mode for printers that do not support GS v 0. */
  toLegacyRaster(): number[] {
    const h = Math.max(40, Math.ceil(this.y + 20));
    const c = document.createElement("canvas");
    c.width = WIDTH;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, WIDTH, h);
    for (const op of this.ops) op(ctx);
    const px = ctx.getImageData(0, 0, WIDTH, h).data;
    const isBlack = (x: number, y: number) => {
      if (y >= h) return false;
      const idx = (y * WIDTH + x) * 4;
      const lum = (px[idx] * 299 + px[idx + 1] * 587 + px[idx + 2] * 114) / 1000;
      return px[idx + 3] > 128 && lum < 128;
    };

    const out: number[] = [0x1b, 0x33, 24]; // line spacing = 24 dots
    for (let y0 = 0; y0 < h; y0 += 24) {
      out.push(0x1b, 0x2a, 33, WIDTH & 0xff, (WIDTH >> 8) & 0xff);
      for (let x = 0; x < WIDTH; x++) {
        for (let block = 0; block < 3; block++) {
          let value = 0;
          for (let bit = 0; bit < 8; bit++) {
            if (isBlack(x, y0 + block * 8 + bit)) value |= 0x80 >> bit;
          }
          out.push(value);
        }
      }
      out.push(0x0a);
    }
    out.push(0x1b, 0x32); // restore default line spacing
    return out;
  }
}

// ── native 2D QR (loyalty claim on the receipt) ───────────────────────────────

function qrBytes(text: string): number[] {
  const data = Array.from(new TextEncoder().encode(text));
  const len = data.length + 3;
  const pL = len & 0xff;
  const pH = (len >> 8) & 0xff;
  return [
    0x1d,
    0x28,
    0x6b,
    0x04,
    0x00,
    0x31,
    0x41,
    0x32,
    0x00, // model 2
    0x1d,
    0x28,
    0x6b,
    0x03,
    0x00,
    0x31,
    0x43,
    0x07, // module size 7
    0x1d,
    0x28,
    0x6b,
    0x03,
    0x00,
    0x31,
    0x45,
    0x31, // error correction M
    0x1d,
    0x28,
    0x6b,
    pL,
    pH,
    0x31,
    0x50,
    0x30,
    ...data, // store data
    0x1d,
    0x28,
    0x6b,
    0x03,
    0x00,
    0x31,
    0x51,
    0x30, // print
  ];
}

async function loadBitmap(
  url: string,
): Promise<{ bmp: CanvasImageSource; w: number; h: number } | null> {
  try {
    // Fetch to a blob first: a blob-URL image is same-origin and won't taint the
    // canvas (a cross-origin <img> would make getImageData throw). Fails closed
    // (no logo) when offline or CORS-blocked.
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 4000);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(t);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (typeof createImageBitmap === "function") {
      const bmp = await createImageBitmap(blob);
      return { bmp, w: bmp.width, h: bmp.height };
    }
    const objUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objUrl;
    });
    URL.revokeObjectURL(objUrl);
    return { bmp: img, w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    return null;
  }
}

// ── RECEIPT (counter / customer) ──────────────────────────────────────────────

export async function buildReceipt(p: ReceiptPayload): Promise<Uint8Array> {
  await ensureFonts();
  const d = new Doc(40);
  const now = new Date();

  if (p.logoUrl) {
    const logo = await loadBitmap(p.logoUrl);
    if (logo) d.logo(logo.bmp, logo.w, logo.h);
  }

  d.text(p.restaurant || "Restaurant", S.big, "center");
  if (p.document_title) d.text(p.document_title, S.bold, "center");
  if (p.seller_legal_name_en) d.text(p.seller_legal_name_en, S.small, "center");
  if (p.promo) d.text(p.promo, S.small, "center");
  if (p.address) d.text(p.address, S.small, "center");
  if (p.seller_tax_id) d.text(`เลขประจำตัวผู้เสียภาษี ${p.seller_tax_id}`, S.small, "center");
  if (p.seller_branch) d.text(p.seller_branch, S.small, "center");
  d.rule();

  d.text(`วันที่ ${fmtDate(now)}  เวลา ${fmtTime(now)}`, S.norm);
  if (p.invoice_no) d.text(`เลขที่ใบเสร็จรับเงิน ${p.invoice_no}`, S.norm);
  d.text(`โต๊ะ ${p.table ?? "-"}`, S.norm);
  if (p.customer_name) {
    d.rule();
    d.text(`ลูกค้า ${p.customer_name}`, S.norm);
    if (p.customer_tax_id) d.text(`เลขประจำตัวผู้เสียภาษี ${p.customer_tax_id}`, S.small);
    if (p.customer_address) d.text(`ที่อยู่ ${p.customer_address}`, S.small);
    if (p.customer_branch) d.text(p.customer_branch, S.small);
  }
  d.rule();

  d.text("รายการ", S.bold);
  d.feed(4);

  const items = p.items ?? [];
  let subtotal = 0;
  for (const it of items) {
    const name = it.name_th || it.name_en || "Item";
    const qty = Number(it.qty) || 0;
    const lineTotal = (Number(it.unit_price) || 0) * qty;
    subtotal += lineTotal;
    d.receiptItem(qty, name, money(lineTotal), S.norm);
    if ((it.discount_amount ?? 0) > 0) {
      d.row(`  ${it.discount_label || "ส่วนลดรายการ"}`, "-" + money(it.discount_amount!), S.small);
    }
  }
  d.rule();

  const shownSub = items.length > 0 ? subtotal : p.total;
  d.row("ยอดรวมก่อนส่วนลด", money(shownSub), S.norm);
  if ((p.discountAmount ?? 0) > 0) d.row("ส่วนลดรวม", "-" + money(p.discountAmount!), S.norm);
  if ((p.memberDiscountAmount ?? 0) > 0)
    d.row("ส่วนลดสมาชิก", "-" + money(p.memberDiscountAmount!), S.norm);
  if ((p.pointsDiscountAmount ?? 0) > 0)
    d.row("ใช้แต้ม", "-" + money(p.pointsDiscountAmount!), S.norm);
  if ((p.serviceFeeAmount ?? 0) > 0) d.row("ค่าบริการ", money(p.serviceFeeAmount!), S.norm);
  if ((p.vatAmount ?? 0) > 0) d.row(`VAT (${p.vatRate ?? 7}%)`, money(p.vatAmount!), S.norm);
  if ((p.roundingAdjustment ?? 0) !== 0) d.row("ปัดเศษ", money(p.roundingAdjustment!), S.norm);

  d.rule(true);
  d.row("ยอดสุทธิ", money(p.total), S.xl);
  d.rule(true);

  for (const pay of p.payments ?? []) {
    const label =
      pay.method === "cash"
        ? "เงินสด"
        : pay.method === "qr"
          ? "QR"
          : pay.method === "gov_qr"
            ? "60/40"
            : "บัตรเครดิต";
    d.row(label, money(pay.amount), S.norm);
    if ((pay.cash_received ?? 0) > 0) d.row("  รับมา", money(pay.cash_received!), S.small);
    if ((pay.change_due ?? 0) > 0) d.row("  ทอน", money(pay.change_due!), S.small);
  }
  d.rule();
  d.text("ขอบคุณค่ะ · Thank you", S.bold, "center");

  const out: number[] = [];
  appendBytes(out, INIT);
  appendBytes(out, d.toRaster());
  if (p.loyaltyClaimUrl) {
    const loyalty = new Doc(40);
    loyalty.text("สแกน QR เพื่อรับคะแนน", S.bold, "center");
    loyalty.text("Scan to collect points", S.norm, "center");
    if ((p.loyaltyEarnPoints ?? 0) > 0) {
      loyalty.text(`+${Math.floor(p.loyaltyEarnPoints!)} points`, S.bold, "center");
    }
    loyalty.text("ใช้ได้ภายใน 30 วัน · Valid for 30 days", S.small, "center");
    out.push(0x0a);
    appendBytes(out, loyalty.toRaster());
    appendBytes(out, ALIGN_CENTER);
    appendBytes(out, qrBytes(p.loyaltyClaimUrl));
    out.push(0x0a);
  }
  appendBytes(out, CUT);
  return Uint8Array.from(out);
}

// ── KITCHEN TICKET (Thai + Burmese) ───────────────────────────────────────────
// Tall top margin: staff clip tickets onto a hold-bar by the top edge, so the
// time (top-right) must stay visible below the clip.

export async function buildKitchen(p: KitchenPayload): Promise<Uint8Array> {
  await ensureFonts();
  const d = new Doc(120);
  const sentAt = p.sent_at ? new Date(p.sent_at) : new Date();
  const burmeseOn = printBurmeseEnabled();
  const isQr = p.source === "qr";
  const isCounter =
    p.footer === "counter" ||
    p.ticket_type === "front" ||
    p.ticket_type === "kitchen_check" ||
    p.department === "COUNTER" ||
    p.department === "KITCHEN CHECK";
  const lines = p.lines ?? [];

  d.text(fmtTime(sentAt), S.small, "right");
  if (p.order_no) d.text(`#${p.order_no}`, S.bold);

  const zone = p.department || p.station || lines.find((l) => l.zoneLabel)?.zoneLabel;
  if (zone) d.text(`โซน : ${zone}`, S.norm);

  d.text(`โต๊ะ ${p.table ?? "?"}`, S.big);
  // Round numbers are useful in the on-screen order history, but printing them
  // on a normal ticket makes a fresh order look like a reprint.  Paper tickets
  // only call out the exceptional case below: an explicit reprint.
  if (p.reprint) d.text("*** REPRINT · พิมพ์ซ้ำ ***", S.bold, "center");
  if (p.waiter) d.text(`โดย ${p.waiter}`, S.norm);
  d.text(
    p.order_type === "void"
      ? "ยกเลิกรายการ (VOID / CANCEL)"
      : p.order_type === "added"
        ? "เพิ่มออเดอร์ (ADDED)"
        : "ออเดอร์ใหม่ (NEW)",
    p.order_type === "void" ? S.big : S.small,
  );
  if (isQr) d.text("[ QR ORDER ]", S.bold);
  d.text(`รายการ (${lines.length})`, S.norm);
  d.rule(true);

  for (const it of lines) {
    const th = it.name_th || it.name_en || "Item";
    const my = it.name_my;
    const qty = Number(it.qty) || 0;
    const set = it.set_config;
    d.text(`${qty}x  ${th}`, set ? S.setTitle : S.item);
    if (set) {
      const children = [
        ...(set.main ? [{ label: "MAIN", ...set.main }] : []),
        ...((set.sides ?? []).map((side, index) => ({
          label: `SIDE ${index + 1}`,
          ...side,
        }))),
        ...(set.drink ? [{ label: "DRINK", ...set.drink }] : []),
        {
          label: "RICE",
          th: set.rice === "porridge" ? "ข้าวต้ม" : "ข้าวสวย",
          en: set.rice === "porridge" ? "Rice porridge" : "Steamed rice",
        },
      ];
      for (const child of children) {
        d.textIndented(`└ ${child.label}`, S.setLabel, 18);
        d.textIndented(child.th || child.en || "-", S.setDish, 58);
        if (child.en && child.en.toLocaleLowerCase() !== child.th?.toLocaleLowerCase()) {
          d.textIndented(child.en, S.setEnglish, 58);
        }
        d.feed(5);
      }
    } else {
      // Burmese line under the Thai name on every operational ticket (FRONT/counter
      // included) — unless this device has turned Burmese off in POS settings.
      if (burmeseOn && my && my !== th) d.text(my, S.myBold);
      if (it.notes) d.text(`   ** ${it.notes} **`, S.norm);
    }
    const modifiers = it.modifiers ?? [];
    if (modifiers.length > 0) {
      d.feed(4);
      d.textIndented("เพิ่ม / ADD-ON", S.addonLabel, 18);
    }
    for (const mod of modifiers) {
      const q = mod.qty ?? 1;
      const qs = q > 1 ? ` x${q}` : "";
      const price = mod.price ?? 0;
      const ps = price > 0 ? ` +${Math.round(price * q)}` : "";
      const on = mod.option_name ?? "Option";
      d.addon(`${on}${qs}`, ps);
    }
    // Keep adjacent dishes visually distinct when staff scan a long ticket.
    d.feed(12);
  }
  d.rule(true);
  d.text(isCounter ? "COUNTER" : "KITCHEN  မီးဖိုချောင်", S.bold, "center");

  const out: number[] = [...INIT];
  if (p.alert_beep && !isCounter) appendBytes(out, BEEP);
  // Counter printers in this shop need the older banded bitmap mode for long
  // checklist tickets; it also avoids overrunning their small raster buffer.
  appendBytes(out, isCounter ? d.toLegacyRaster() : d.toRaster());
  appendBytes(out, CUT);
  return Uint8Array.from(out);
}

// ── TABLE QR SLIP (guest scans to self-order) ─────────────────────────────────
// Render the QR into the same raster as the text. Some counter printers accept
// raster graphics but silently ignore the optional ESC/POS native QR commands.

export async function buildTableQr(p: TableQrPayload): Promise<Uint8Array> {
  await ensureFonts();
  const { default: QRCode } = await import("qrcode");
  const qrCanvas = document.createElement("canvas");
  await QRCode.toCanvas(qrCanvas, p.url, {
    width: 320,
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#000000", light: "#ffffff" },
  });

  const d = new Doc(24);
  // Keep the table QR slip ASCII-only. A common 80 mm counter-printer
  // firmware corrupts large Thai glyphs even when they arrive as a raster,
  // which can make the heading overlap and become unreadable. Kitchen and
  // receipt tickets keep their normal multilingual rendering.
  d.text("LONMOH", S.big, "center");
  d.text(`TABLE ${p.table ?? "-"}`, S.xl, "center");
  if (p.guests && p.guests > 0) d.text(`${p.guests} guests`, S.norm, "center");
  d.rule();
  d.text("Scan to order", S.bold, "center");
  d.feed(8);
  d.logo(qrCanvas, qrCanvas.width, qrCanvas.height);

  const out: number[] = [];
  appendBytes(out, INIT);
  appendBytes(out, d.toLegacyRaster());
  out.push(0x0a, 0x0a);
  appendBytes(out, CUT);
  return Uint8Array.from(out);
}

// ── X / Z SHIFT REPORT ───────────────────────────────────────────────────────

export async function buildReport(p: ReportPayload): Promise<Uint8Array> {
  await ensureFonts();
  const d = new Doc(32);
  const printedAt = p.printed_at ? new Date(p.printed_at) : new Date();

  d.text(p.restaurant || "Restaurant", S.big, "center");
  const reportTitle = p.report_type === "OPEN" ? "OPEN SHIFT" : p.report_type === "SALES" ? "SALES REPORT" : `${p.report_type} REPORT`;
  d.text(reportTitle, S.xl, "center");
  if (p.report_type === "Z") {
    // The Z report is normally closed after midnight. Make the sales date the
    // dominant date and explicitly label the later timestamp as the close time
    // so staff cannot mistake a 9 October print for 9 October sales.
    d.rule(true);
    d.text("SALES DATE / วันที่ขาย", S.bold, "center");
    d.text(fmtBusinessDay(p.business_day), S.xl, "center");
    d.text(`CLOSED / ปิดกะ: ${fmtDate(printedAt)} ${fmtTime(printedAt)}`, S.small, "center");
  } else {
    d.text(`Business day ${p.business_day}`, S.small, "center");
    d.text(`${fmtDate(printedAt)} ${fmtTime(printedAt)}`, S.small, "center");
  }
  d.rule(true);

  for (const section of p.sections) {
    d.text(section.title.toUpperCase(), S.bold);
    for (const row of section.rows) {
      d.row(row.label, row.value, row.bold ? S.bold : S.small, row.indent ? 30 : 0);
    }
    d.rule();
  }

  if (p.operator_name && (p.report_type === "OPEN" || p.report_type === "Z")) {
    const label = p.report_type === "OPEN"
      ? "OPENED BY / ผู้เปิดกะ"
      : "CLOSED BY / ผู้ปิดกะ";
    d.text(`${label}: ${p.operator_name}`, S.bold, "center");
    d.feed(4);
  }
  d.text(reportTitle, S.bold, "center");
  const out: number[] = [];
  appendBytes(out, INIT);
  appendBytes(out, d.toLegacyRaster());
  out.push(0x0a, 0x0a);
  appendBytes(out, CUT);
  return Uint8Array.from(out);
}

// ── on-screen / self test (Latin + Thai + Burmese) ────────────────────────────

export async function buildTest(label = "APP"): Promise<Uint8Array> {
  await ensureFonts();
  const d = new Doc(24);
  d.text("LONMOH TEST", S.big, "center");
  d.text(label, S.norm, "center");
  d.text(`${fmtDate(new Date())} ${fmtTime(new Date())}`, S.small, "center");
  d.rule();
  d.text("ไทย: ทดสอบพิมพ์ภาษาไทย", S.norm);
  d.text("မြန်မာ: စမ်းသပ်ပုံနှိပ်ခြင်း", S.myBold);
  d.text("English: print test OK", S.norm);
  d.rule();
  const out: number[] = [];
  appendBytes(out, INIT);
  appendBytes(out, d.toRaster());
  appendBytes(out, CUT);
  return Uint8Array.from(out);
}

// ── dispatch ──────────────────────────────────────────────────────────────────

export async function buildEscPos(
  payload: PrintPayload,
  printer?: "counter" | "kitchen",
): Promise<Uint8Array> {
  if (payload.kind === "receipt") return buildReceipt(payload);
  if (payload.kind === "table_qr") return buildTableQr(payload);
  if (payload.kind === "report") return buildReport(payload);
  if (payload.kind === "order_ticket" || printer === "kitchen")
    return buildKitchen(payload as KitchenPayload);
  throw new Error(`Unknown print payload kind: ${(payload as { kind?: string }).kind}`);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
