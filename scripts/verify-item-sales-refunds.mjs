// Regression guard: the Manager item-sales feed must not count fully refunded
// bills. On 2026-12-31 a wrong-table bill was refunded and rung up again, and the
// feed returned both.
import { readFileSync } from "node:fs";

const source = readFileSync("src/routes/api/public/item-sales.$date.ts", "utf8");
const billsQuery = source.match(/\.from\("bills"\)[\s\S]*?\.not\("is_test"/)?.[0] ?? "";
const statuses = billsQuery.match(/\.in\("status", \[([^\]]*)\]\)/)?.[1];
const listed = (statuses ?? "").split(",").map((s) => s.trim().replace(/"/g, "")).filter(Boolean).sort();

if (listed.join(",") !== "paid,partial_refund") {
  console.error(
    `Item-sales refund guard failed: feed bill statuses must be paid and partial_refund only, found [${listed.join(", ")}].`,
  );
  process.exit(1);
}
console.log("Item-sales refund guard passed.");
