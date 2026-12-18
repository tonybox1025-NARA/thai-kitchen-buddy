import fs from "node:fs";

// Regression guard: a takeout/special order must be created exactly once per tap.
// A missing re-entrancy lock let a double tap (touchscreen ghost events) race two
// create calls, leaving one empty "ghost" order (and sometimes a duplicate number).
const pos = fs.readFileSync("src/routes/_app/pos.tsx", "utf8");

const checks = [
  [pos.includes("creatingSpecialRef"), "re-entrancy lock ref for special-order creation"],
  [
    /if \(creatingSpecialRef\.current\) return;/.test(pos),
    "second tap is ignored while a create is in flight",
  ],
  [
    pos.includes("creatingSpecialRef.current = true") &&
      pos.includes("creatingSpecialRef.current = false"),
    "lock is acquired and released",
  ],
  [
    /finally\s*{[^}]*creatingSpecialRef\.current = false/.test(pos),
    "lock is released in a finally block (survives early returns/errors)",
  ],
  [
    pos.includes("disabled={creatingSpecial !== null}"),
    "New takeout order button is disabled while creating",
  ],
];

const missing = checks.filter(([ok]) => !ok).map(([, label]) => label);
if (missing.length) {
  console.error(`Takeout single-create regression guard failed: ${missing.join(", ")}`);
  process.exit(1);
}
console.log("Takeout single-create regression guard passed.");
