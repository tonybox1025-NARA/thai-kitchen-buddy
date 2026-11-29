import fs from "node:fs";

const reports = fs.readFileSync("src/routes/_app/reports.tsx", "utf8");

const checks = [
  [
    reports.includes('rpc("staff_tab_unpaid_details")'),
    "Staff Credit must load the existing unpaid charge details",
  ],
  [reports.includes("aria-expanded={expanded}"), "Employee rows must expose their expanded state"],
  [
    reports.includes("onClick={() => onToggle(row.staff_id)}"),
    "Employee rows must open and close on click",
  ],
  [reports.includes("charge.order_number"), "Expanded details must show the source order number"],
  [reports.includes('timeZone: "Asia/Bangkok"'), "Charge timestamps must render in Bangkok time"],
  [
    reports.includes("Number(charge.subtotal)") &&
      reports.includes("Number(charge.discount_amount)") &&
      reports.includes("Number(charge.amount)"),
    "Expanded details must show subtotal, discount, and outstanding amount",
  ],
];

const failed = checks.filter(([ok]) => !ok).map(([, message]) => message);
if (failed.length > 0) {
  console.error(failed.map((message) => `- ${message}`).join("\n"));
  process.exit(1);
}

console.log("Staff Credit drill-down regression checks passed.");
