import fs from "node:fs";

// Regression guard: the customer-receipt (tax-invoice) form must auto-save an
// unsaved draft so staff can step away mid-entry (e.g. open a new table) and
// resume without retyping. The draft lives in localStorage, is restored on
// mount/search, and is cleared once the record is committed to the server.
const page = fs.readFileSync("src/routes/_app/receipts.tsx", "utf8");

const checks = [
  [page.includes("RECEIPT_DRAFT_KEY"), "named localStorage key for the buyer draft"],
  [
    page.includes("writeReceiptDraft(") &&
      page.includes("readReceiptDraft(") &&
      page.includes("clearReceiptDraft("),
    "draft write/read/clear helpers",
  ],
  [
    page.includes("localStorage.setItem(RECEIPT_DRAFT_KEY") &&
      page.includes("localStorage.getItem(RECEIPT_DRAFT_KEY") &&
      page.includes("localStorage.removeItem(RECEIPT_DRAFT_KEY"),
    "draft persisted to and restored from localStorage",
  ],
  [
    page.includes("useEffect(() => {") && /\[buyer, data\]/.test(page),
    "effect persists the form whenever the buyer info changes",
  ],
  [
    page.includes("void search(draft.query)"),
    "an existing draft reloads its receipt on mount",
  ],
  [
    page.indexOf("clearReceiptDraft()") < page.indexOf("Receipt saved") &&
      page.indexOf("clearReceiptDraft()") > -1,
    "draft is cleared after a successful save",
  ],
  [page.includes("restoredDraft"), "UI signals when an unsaved draft was restored"],
];

const missing = checks.filter(([ok]) => !ok).map(([, label]) => label);
if (missing.length) {
  console.error(`Receipt draft auto-save regression guard failed: ${missing.join(", ")}`);
  process.exit(1);
}
console.log("Receipt draft auto-save regression guard passed.");
