# Shared AI Change Log

## 2027-01-02 — Item-sales feed no longer counts fully refunded bills

- Agent: Claude Code (approved by Tony).
- Found: on 2026-12-31 a wrong-table bill was refunded and rung up again; `/api/public/item-sales/:date` returned both, so a Manager re-import showed the sale and its stock use twice. The batch already saved in Manager did not include it.
- Scope: the feed takes `paid` and `partial_refund` bills only. Partial refunds are unchanged. No database change, no Android release. Food that is cooked and then fully refunded is no longer auto-deducted and belongs in Waste Log.
- Guard: `scripts/verify-item-sales-refunds.mjs`, added to `verify:regressions`.

## 2026-12-30 — Member signup on the table LINE screen (approved; awaiting merge and publish)

- Agent: Claude Code (requested by Jenerae).
- Scope: signup is optional and never part of the scan steps. A small banner on the QR menu (hidden for members, staff mode and a non-empty basket) opens the form (name, phone, optional birthday). New `/api/public/wallet-register` verifies the LINE token; an existing membership links only when phone and name both match. No signup points, no database change.
- Approval: Tony approved customer signup on 2026-12-30, relayed by Jenerae. AGENTS.md updated.
- Verification: build with regression suite; browser test with mocked LINE and API.
- Delivery: not merged or published. Real phone and real data not tested.
- Follow-up: the older `/api/public/wallet-phone` still links by phone alone.

## 2026-12-30 — One Add Friend tap on the table LINE screen

- Agent: Claude Code (requested by Jenerae).
- Decision: customers were confused by seeing the same button again. Inside the LIFF app the friend popup now opens by itself and then the menu; after returning to the browser the screen shows only "สั่งอาหาร / Order".
- Verification: build with regression suite; browser test with a mocked LIFF.
- Delivery: awaiting merge and publish; needs a real-phone test.

## 2026-12-30 — Fix: Add Friend LINE left customers in the chat

- Agent: Claude Code (reported by Jenerae with a phone recording).
- Scope: `wallet.tsx` table gate. The earlier entry below is published and live.
- Decision: opening the line.me add-friend URL inside LIFF closed the page and stranded the customer. Use `liff.requestFriendship()` (popup over the page), then always continue to the menu, also on error.
- Verification: build with regression suite; browser test with a mocked LIFF (success and error).
- Delivery: awaiting merge and publish; needs a real-phone test. The popup needs the LINE Login channel linked to the OA and LIFF size Full.

## 2026-12-30 — LINE add-friend screen before the customer QR menu (approved; awaiting merge and publish)

- Agent: Claude Code (requested by Jenerae).
- Scope: first visit to `/menu/<table>` goes to a one-button "Add Friend LINE" screen on `/wallet?back=...` (with Skip), then returns to the menu. Inside LINE the LINE identity is saved to the member card. Not linked to the table order. No database change.
- Approval: Tony approved on 2026-12-30 (relayed by Jenerae, who was with him). AGENTS.md rule updated; loyalty selection and payment stay on SUNMI.
- Git: `claude/qr-line-button-20261230` on the `jeneraeda-del` fork (canonical push is denied), opened as a pull request.
- Delivery: not pushed, merged or published. Real LINE login and add-friend return not tested on a phone.
- Follow-up: to open LINE straight from the camera scan, the printed QR URL must change to the liff.line.me link (POS app update).

## 2026-12-19 — Release add-on minimum-choices on Android v1.1.99

- Agent: Claude Opus 4.8.
- Packages the min_select feature (staff order-screen enforcement + Settings → Add-ons Min/Max) into Android v1.1.99.
- Build: versionCode 101 / versionName 1.1.99, signing certificate SHA-256 `301d4796a027c686d9e5b58146e49f6d645448d5ceb9b01279b68272409f39d3` (matches v1.1.98 → upgrades in place), file SHA-256 `fa829cab86d31421c4680d09525bc0c99ce792b18d591667d9c70a915033f0b0`. Released as `LONMOH-POS-v1.1.99.apk`; reaches devices after staff tap "Check for updates".
- QR/web side already shipped via the Lovable deploy of the same source.

## 2026-12-19 — Add-on groups get a "minimum choices" setting (DEPLOYED)

- Agent: Claude Opus 4.8 (landed the patch handed over by Claude Code / Jenerae).
- Scope: new column `addon_groups.min_select`, Min/Max inputs in Settings → Add-ons, enforced on the staff order screen (`order.$orderId.tsx`), QR menu API (`qr-menu.$tableCode.ts`) and QR order API (`qr-order.ts`, server-side 400 reject). Replaces the earlier hardcoded `kitchen_name = เนื้อ` rule; any future group with a minimum becomes required too.
- DB: `min_select integer NOT NULL DEFAULT 0 CHECK (>=0)` applied directly to the POS Supabase via the Lovable connector (verified: column present, the 5 egg-rice meat groups `kitchen_name='เนื้อ'` set to min 1, no other group affected). This table is supabase-migrations-managed (not in `drizzle/schema.ts`); the change is NOT recorded in `drizzle/migrations`, so if a future Lovable migration ever errors on an already-existing object, contact Lovable support. The `supabase/migrations/20261220090000_addon_group_min_select.sql` record is idempotent.
- Verification: tsc clean + full build-enforced regression suite + vite/nitro build passed from isolated worktree. Live ordering flow (actually blocking an add) not exercised to avoid writing real production orders.
- Delivery: merged to main → Lovable (`Thai Harmony POS` 36755238) synced + deployed for the QR/web side; staff order screen + Settings Min/Max UI ship in the new Android APK.
- Follow-up: on a SUNMI, confirm an egg-rice sauce dish can't be added without a meat pick, and 1–3 picks work; other menus unchanged.

## 2026-12-20 — Egg rice pictures cut out on white, salt-and-chilli added (production data, owner-requested)

- Agent: Claude Code. All 5 sauce menus now use a cut-out on white. คั่วพริกเกลือ uses a picture the owner sent that looks to be from the internet; replace with an own photo when possible. Uploaded via the Manager form (not saved), `image_url` set in POS and Manager.

## 2026-12-20 — Pictures on 4 egg rice sauce menus (production data, owner-requested)

- Agent: Claude Code. Uploaded to Manager `menu-images` through the Manager menu form (not saved), then `image_url` set in POS and Manager for ลาบทอด, กะเพรากรอบ, ผัดกระเทียม, ต้มยำแห้ง. คั่วพริกเกลือ has no picture yet. Rollback: clear `image_url`.

## 2026-12-20 — Egg rice sauce menus named ข้าวไข่ข้น + sauce (production data, owner-requested)

- Agent: Claude Code. POS and Manager: e.g. `ข้าวไข่ข้น + กะเพรากรอบ (หมูสับ/ไก่สับ/หมูกรอบ)` / `Creamy Omelette Rice + Crispy Basil (...)`. Names only.

## 2026-12-20 — Plain egg rice renamed ข้าวไข่ข้น Original (production data, owner-requested)

- Agent: Claude Code. POS and Manager: `ข้าวไข่ข้นเปล่า` → `ข้าวไข่ข้น Original` / `Original Creamy Omelette Rice`. Name only.

## 2026-12-20 — Khai Yerm egg rice: require a topping, plus the record of the same day's menu data

- Agent: Claude Code. Branch `claude/egg-rice-khai-yerm-20261220`, handed to the owner as a patch (push denied).
- Code (NOT deployed): an add-on group with kitchen_name `เนื้อ` needs at least one pick, in the QR menu API, the QR order API (server check) and the staff order screen. Any future group with that kitchen name becomes required too. Type check and `npm run build` passed; the minimum itself is not live-verified.
- Data (already live): category `🥚 ข้าวไข่ข้น`; plain egg rice ฿59 and 5 flavour menus ฿59 (กะเพรากรอบ, ผัดกระเทียม, คั่วพริกเกลือ, ต้มยำแห้ง, ลาบทอด), meat names in the menu names; toppings +40 larb / +50 / +110 crispy pork, max 3. Paired, pork belly and standalone crispy pork menus were removed or closed. `supabase/scripts/pos-khai-yerm-*.sql` are the history of those writes: do not rerun them.

## 2026-12-19 — Per-device toggle to hide Burmese on kitchen/front tickets (Android v1.1.98)

- Agent: Claude
- Scope: raster ticket composer (`src/lib/print/raster.ts`), on-screen kitchen preview (`src/components/print/KitchenTicketPreview72.tsx`), POS Settings → "Direct printing (this device)" (`src/routes/_app/settings.tsx`), new per-device preference (`src/lib/print/print-prefs.ts`)
- Problem: staff found three languages on each operational ticket too cluttered and asked to pause the Burmese (`name_my`) line.
- Decision: POS-placed orders, crew reprints, and QR orders all render through the same `buildKitchen`, so gate the Burmese line on a single render-time check. Backed by a per-device localStorage flag (`print_burmese`), defaulting ON so behavior is unchanged until a device turns it off in Settings. No DB, printer-config, QR-server, or menu-data change; Thai (and English on sets) stay as-is.
- Verification: updated `verify-kitchen-ticket-hierarchy.mjs` guard to the gated line; TypeScript, full build-enforced regression suite, and `build:android` passed from an isolated worktree. Signed release APK reports versionCode 100 / v1.1.98, signing certificate SHA-256 `301d4796a027c686d9e5b58146e49f6d645448d5ceb9b01279b68272409f39d3` (matching v1.1.97), and file SHA-256 `eee6cb5595d2d9578ad28aea4cdb0183cbf92af824e90687be312e42bcefbc0e`. Live printing not exercised (APK-only path).
- Git: `claude/android-v1.1.98`.
- Delivery: source merged; released as `LONMOH-POS-v1.1.98.apk`. Reaches devices after staff tap "Check for updates"; Burmese disappears only once a device flips the new switch off.
- Follow-up: on the printing SUNMI(s), turn "Print Burmese on tickets" off and confirm a kitchen and a QR ticket print Thai only.

## 2026-12-18 — Fix duplicate takeout orders and auto-save in-progress receipt drafts

- Agent: Claude
- Scope: POS Tables → takeout order creation (`src/routes/_app/pos.tsx`) and the customer-receipt / tax-invoice form (`src/routes/_app/receipts.tsx`)
- Problem 1: tapping "New takeout order" could fire twice (touchscreen ghost/rapid taps). Because `createSpecialOrder` is async (count → insert), the two calls raced and left one empty "ghost" order — sometimes even sharing a receipt number (observed TO-301/302, TO-273/274, duplicate TO-287).
- Decision 1: add a re-entrancy lock (`creatingSpecialRef`, released in `finally`) and disable the button while a create is in flight, so each tap creates exactly one order. No schema change.
- Problem 2: customer info typed into the invoice form lived only in component state, so stepping away mid-entry (opening a new table, etc.) discarded everything and forced a full retype.
- Decision 2: auto-save the in-progress buyer form to localStorage on every edit; restore it on mount/search; show an "unsaved draft restored" banner with a Start-over button; clear the draft once the record is committed to the server. localStorage-based so it also survives an app reload and works offline. No schema change.
- Verification: two new regression guards (`verify-takeout-single-create.mjs`, `verify-receipt-draft-autosave.mjs`) wired into `verify:regressions`; TypeScript, full build-enforced regression suite, and production build passed from an isolated worktree. Live UI not exercised to avoid inserting real orders into production.
- Git: `claude/fix-takeout-dup-and-receipt-draft`; exact commit reported with delivery.
- Delivery: source implementation only; merge and Lovable publication are separate.
- Follow-up: cancel the one empty `TO-301` order left open in production; confirm with counter staff after publication that a single takeout order opens per tap and that a half-typed invoice resumes.

## 2026-11-28 — Expand Staff Credit into employee charge details

- Agent: Codex
- Scope: POS Reports Staff Credit tab and period Staff Credit card
- Decision: reuse the existing read-only `staff_tab_unpaid_details` RPC; clicking an employee expands their unpaid order number, Bangkok timestamp, subtotal, discount, and outstanding amount without changing financial records
- Verification: dedicated Staff Credit drill-down regression guard, TypeScript, full regression suite, and production build
- Delivery: pending PR, merge, and Lovable publication
- Follow-up: verify one employee row against the existing Tables → Staff tab balance after publication

## 2026-11-28 — Surface staff credit and resolve close exceptions from Reports

- Agent: Codex
- Scope: Reports navigation, current staff receivables, close-review UI, an atomic manager recovery RPC, and a keyed read-only recovery feed for Manager synchronization.
- Decision: expose Staff Credit as a top-level Reports tab; replace acknowledgement-only close notices with guarded `Empty order`, `Staff credit`, or `Customer paid` recovery choices. A notice closes only after the source order, staff charge, or missing tender is repaired, and repeated recovery calls are idempotent.
- Late unpaid orders that never reached checkout have no Bill. The customer-paid recovery reconstructs one undiscounted Bill from the preserved non-voided item rows, links it to the original shift, adds only the missing tender, and closes it atomically; it does not reopen the historical table or shift.
- Verification: AI protocol guard, TypeScript, full build-enforced regression suite, and production build passed from an isolated worktree.
- Git: `codex/staff-credit-closing-resolution`; exact commit is reported with delivery.
- Delivery: source implementation only. Database migration, merge, Lovable publication, Manager re-import automation, and live behavior remain separate until completed and verified.
- Follow-up: test each recovery type against seeded close-review records, connect Manager to re-import the affected business day, then publish and perform a live end-to-end check.

## 2026-11-27 — Record opening and closing employees on shift reports

- Agent: Codex
- Scope: register open and Z-close workflows, saved shift audit fields, OPEN/Z thermal and browser prints, historical Z reprints, and Android v1.1.96
- Decision: require a first-step selection from THA, GIFT, TANNIE, JAY, or TONY without adding login or authorization; save the selected crew member separately from the signed-in account and print `OPENED BY` or `CLOSED BY` at the bottom of the corresponding report
- Verification: dedicated shift-operator regression guard, full build-enforced regression suite, production web build, Android bundle sync, and signed v1.1.96 release build passed. APK reports versionCode 98 / v1.1.96, signing certificate SHA-256 `301d4796a027c686d9e5b58146e49f6d645448d5ceb9b01279b68272409f39d3` (matching v1.1.95), and file SHA-256 `b0a714083b0a999a8d9a7804f3115eea4e208344f4daa07db594bf0233da6de4`
- Git: `codex/shift-operator-reports`; see the commit containing this entry
- Delivery: source merged, production database migration applied, and Lovable publication initiated; Android v1.1.96 release and physical SUNMI verification are reported separately
- Follow-up: after delivery, select one employee on OPEN and another on Z close, then confirm both names on the physical tickets and the closing name on a Z-history reprint

## 2026-11-25 — Add a dedicated Reviewer complimentary checkout

- Agent: Codex
- Scope: SUNMI payment discount flow, discount details, Register/X/Z reporting, historical report aggregation, Android v1.1.95, and a build-enforced regression guard.
- Decision: let signed-in SUNMI staff apply one explicit `Reviewer` preset that discounts the remaining merchandise balance to zero, records no cash/QR/card tender, preserves ordered items and quantities, and stores a durable `__reviewer__` marker so complimentary reviewer meals remain separate from ordinary percent discounts and coupons.
- Verification: dedicated Reviewer guard, AI protocol guard, TypeScript, full regression suite, production build, Android bundle, and signed Gradle release build passed. APK reports versionCode 97 / v1.1.95, signing certificate SHA-256 `301d4796a027c686d9e5b58146e49f6d645448d5ceb9b01279b68272409f39d3` (matching v1.1.94), and file SHA-256 `99dfd10080667705a06c51c54d9bc71bdc84165f6d964e7a385d90c1f8fb78c4`.
- Git: `codex/reviewer-complimentary-discount`; exact commit is reported with delivery.
- Delivery: source and signed v1.1.95 release candidate verified. Merge, Lovable publication, GitHub Android release/SUNMI update, and live checkout verification remain separate until completed.
- Follow-up: merge and publish after verification, release the Android update, then use `Discount → Reviewer → Complete checkout` on the open reviewer table.

## 2026-11-25 — Keep add-on menu text visually subordinate

- Agent: Codex
- Scope: raster kitchen-ticket add-on typography, its regression guard, and SUNMI Android release.
- Decision: retain the bold bilingual `ADD-ON` heading and oversized plus, but render the full add-on menu name and right-aligned price at regular weight so they do not compete with the main menu name. SET and main-menu typography remain unchanged.
- Verification: dedicated kitchen-ticket guard, TypeScript, full regression suite, Android build, and Gradle release build passed. APK reports versionCode 96 / v1.1.94, the same signing certificate as v1.1.93, and file SHA-256 `e332c32b8223b736768a5a3fd04e0e335b6f2b1ba9e93654d653ebf869608626`.
- Git: `codex/kitchen-addon-regular-v1.1.94`; exact merge commit is reported with delivery.
- Delivery: v1.1.94 is published to Lovable and released as `LONMOH-POS-v1.1.94.apk`; installed-device and physical reprint confirmation remain separate.
- Follow-up: publish, install v1.1.94, and reprint the test round for staff confirmation.

## 2026-11-25 — Deliver kitchen ticket hierarchy to SUNMI

- Agent: Codex
- Scope: production publication and SUNMI Android release for the kitchen-ticket hierarchy recorded below.
- Decision: publish the tested raster layout and package the same merged source as Android v1.1.93 so staff can verify it on a real open table without changing any existing order, payment, or database record.
- Verification: merged commit synchronized to Lovable; production deployment header and live print bundle inspected; full Android build passed. APK reports versionCode 95 / v1.1.93, certificate SHA-256 `301d4796a027c686d9e5b58146e49f6d645448d5ceb9b01279b68272409f39d3` (matching v1.1.92), and file SHA-256 `97c7e4dfd0640c0aa2527ca487671dcb485b8f686cbd261e9ba43ff7dc2e3623`.
- Git: PR #111 merged as `3c1209e`; Android release branch `codex/kitchen-ticket-android-v1.1.93`.
- Delivery: Lovable deployment `56a7a876-7572-4068-9c27-915300c90670` is live; Android v1.1.93 is released as `LONMOH-POS-v1.1.93.apk`.
- Follow-up: install v1.1.93 on SUNMI, add one SET item and one ordinary item with a priced add-on to the open table, and inspect both printed tickets before broader use.

## 2026-11-23 — Make kitchen SET choices and add-ons scannable

- Agent: Codex
- Scope: raster kitchen-ticket layout, POS/QR/reprint ticket payloads, and a build-enforced hierarchy regression guard.
- Decision: keep ordinary menu and Myanmar lines intact; print SET titles larger, then show each MAIN/SIDE/DRINK/RICE choice as an indented branch with bold Thai and subordinate English. Print add-ons without a separating rule, using a bilingual heading, oversized plus, bold option name, and the existing price at the far right.
- Verification: dedicated kitchen-ticket guard, AI protocol guard, TypeScript, full regression suite, and production build passed from an isolated worktree.
- Git: `codex/kitchen-ticket-hierarchy`; exact implementation commit is reported with delivery.
- Delivery: source preparation only. No merge, Lovable publication, database change, SUNMI update, or live printer behavior change has occurred.
- Follow-up: review/merge and publish only after approval, then update/refresh SUNMI and print both a SET ticket and an ordinary item with add-on for physical alignment and readability checks.

## 2026-11-18 — Show only food in POS Live top items

- Agent: Codex
- Scope: POS Live `Top items today` ranking and its build-enforced regression guard.
- Decision: rank only menu items whose catalog category is food. Exclude cooked rice/porridge, drinks, beer, whisky/brandy, other alcohol, ice, desserts/ice cream, and promotional/announcement categories; retain food SET menus and food dishes such as fried rice.
- Verification: dedicated POS Live food-category guard, AI protocol guard, TypeScript, full regression suite, and production build passed. The existing whole-file Live lint/Prettier backlog remains outside this focused change.
- Git: `codex/live-food-only-top-items-20261118`; exact commit is reported with delivery.
- Delivery: source implementation verified on the feature branch; merge, Lovable publication, and live verification remain separate.
- Follow-up: complete validation, merge, publish, and verify the live POS bundle.

## 2026-11-05 — Select closing hours and show hourly totals

- Agent: Codex
- Scope: POS Time analysis weekday/hour section and its build-enforced regression guard.
- Decision: replace the fixed after-02:00 summary with selectable start/end hours that support crossing midnight, order weekdays Monday through Sunday, and add actual guest, Bill, and sales totals under every hour column.
- Verification: dedicated Time analysis guard, AI protocol guard, TypeScript, full regression suite, and production build; exact results are reported with delivery.
- Git: `codex/time-analysis-band-totals-20261105`; exact commit is reported with delivery.
- Delivery: source implementation in progress at this entry; merge, Lovable publication, and live verification remain separate.
- Follow-up: complete validation, merge, publish, and verify the live Time analysis bundle.

## 2026-11-05 — Choose a historical month in Time analysis

- Agent: Codex
- Scope: POS Time analysis monthly range controls and the weekday/hour regression guard.
- Decision: keep the Monthly preset but add previous/next controls and a direct month picker. Historical months load their complete Bangkok business-day range, while navigation cannot move beyond the current Bangkok month.
- Verification: dedicated Time analysis guard, AI protocol guard, TypeScript, full regression suite, and production build; exact results are reported with delivery.
- Git: `codex/time-analysis-month-picker-20261105`; exact commit is reported with delivery.
- Delivery: source implementation in progress at this entry; merge, Lovable publication, and live verification remain separate.
- Follow-up: complete validation, merge, publish, and verify the live Time analysis bundle.

## 2026-11-05 — Compare guests and sales by weekday and hour

- Agent: Codex
- Scope: POS Time analysis, weekday/hour averages, after-02:00 closing summary, and a build-enforced regression guard.
- Decision: add a weekday-by-hour matrix and late-night summary using table-open time for guests and payment time for sales. Both remain assigned to the shift `business_day`, so after-midnight activity is not moved to the following weekday.
- Verification: dedicated weekday/hour guard, AI protocol guard, TypeScript, full regression suite, and production build; exact results are reported with delivery.
- Git: `codex/weekday-hour-analysis-20261105`; exact commit is reported with delivery.
- Delivery: source implementation in progress at this entry; merge, Lovable publication, and live verification remain separate.
- Follow-up: complete validation, merge, publish, and verify the live Time analysis bundle.

## 2026-10-24 — Keep open Bills synchronized after item changes

- Agent: Codex
- Scope: open Bill totals, order-line add/change/void handling, and the close-review invariant.
- Decision: recalculate every existing open Bill from authoritative non-voided order lines and saved discounts whenever an order line changes, including service fee, VAT, and rounding. Paid historical Bills remain immutable.
- Verification: build-enforced void-before-payment regression guard plus the full POS validation suite; exact results are reported with delivery.
- Git: `codex/fix-void-before-payment-20261024`; exact commit is reported with delivery.
- Delivery: source and migration pending validation at this entry. The affected 2026-10-24 T08 record is separately repaired only after authoritative production readback.
- Follow-up: validate, merge, apply the migration, repair T08, and confirm no pending close-review record remains.

## 2026-10-24 — Use Manager's current shift on POS Live

- Agent: Codex
- Scope: POS Live attendance response/display and a build-enforced regression guard.
- Decision: prefer Manager's `display_shift` value and retain the old local clock-in inference only as backward compatibility for an older Manager function response. This shows the temporary 15:00–02:00 window without altering raw fingerprint times, payroll calculations or attendance rows.
- Verification: dedicated Live guard, AI protocol guard, TypeScript, the full build-enforced regression suite and production build pass with the canonical Bun lock.
- Git: `codex/live-manager-shift-20261024`, based on `origin/main` `144bf2f`.
- Delivery: source prepared; merge, Lovable publish and authenticated Live verification remain separate until completed. No Android update is required for the web Live page.
- Follow-up: deploy the matching Manager function first, then publish POS and confirm one Live attendance row shows 15:00–02:00.

This append-only log records material completed work by Codex or Claude Code. It complements Git history; it does not replace commits, pull requests, tests, deployment records, or Supabase audit evidence.

Add new entries at the top using this template:

```markdown
## YYYY-MM-DD — Short title

- Agent: Codex | Claude Code
- Scope: files/workflows affected
- Decision: what changed and why
- Verification: commands and results
- Git: branch and commit
- Delivery: pushed/merged, Lovable published or not, device updated or not, live verified or not
- Follow-up: none, or exact remaining work
```

## 2026-10-23 — Archive resigned staff; history no longer blocks removal

- Agent: Claude Code
- Scope: `supabase/migrations/20261023130000_staff_archive_and_history_fks.sql` (applied to prod `36755238-...` via Lovable connector), `src/routes/_app/settings.tsx` (staff manager).
- Decision: a resigned staff member could not be deleted — `orders_staff_debtor_id_fkey` (and other references from bills/voids/shifts/etc.) blocked it, which is correct since those records, including cancelled/voided ones, must stay as history. So staff are now **archived (deactivated)** rather than deleted: the Settings staff list shows only active staff; the trash button archives (admin-PIN gated `set_staff_active`) instead of hard-deleting; a new "Inactive / Resigned" section lists archived staff with Reactivate and a Delete-permanently option. Separately, every nullable "action-by" FK to `staff` (14 of them: orders.staff_debtor_id/opened_by/closed_by, bills.cashier_id, order_items.voided_by, shifts.*, voids.voided_by, etc.) was changed to `ON DELETE SET NULL` so a true delete keeps the record and only clears the staff link. Owner/approver NOT-NULL FKs (staff_tab_charges.staff_id, staff_tab_settlements.staff_id, emergency_menu_price_changes.requested_by/approved_by) intentionally stay RESTRICT. Also: staff LEK (resigned) was archived; their ฿15 staff tab was already `voided` (not outstanding), so no balance is affected.
- Verification: `tsc --noEmit` clean. Post-change DB readback: `list_staff_profiles()` returns 14 active (no LEK); `staff.active=false` for LEK; 20 staff FKs now `ON DELETE SET NULL`, 4 remain RESTRICT by design. POS LIVE and attendance untouched.
- Git: `claude/staff-archive` off `origin/main@c97385c`.
- Delivery: DB changes applied to production and verified; frontend source ready — merge + Lovable publish + live verification pending at this checkpoint. SUNMI APK update only needed if staff management is used on-device (Tony manages staff on web).
- Follow-up: none. Future resignations are self-serve (archive); reactivate or permanently delete from the Inactive section.

## 2026-10-22 — Deliver actual transferred totals including tips

- Agent: Codex
- Scope: production delivery and live verification of the Bill and Sales History transferred-total display recorded below.
- Decision: publish the read-only display correction while keeping bill payments and tips separate in accounting and leaving all stored data and reconciliation calculations unchanged.
- Verification: Lovable synced merge commit `45dae0c`; production identifies deployment `5fa514a6-927f-485b-9ef6-a656d371b285`. The live Bill bundle contains `Bill payment`, `Tip`, and `QR Transfer`, while the live Reports bundle contains actual QR/card received plus bill/tip breakdown markers.
- Git: feature commit `5f6ed48`; merged to `main` as `45dae0c` through PR #90.
- Delivery: live at `https://thai-kitchen-buddy.lovable.app`; no database, payment record, Edge Function, or installed SUNMI Android app was changed.
- Follow-up: none for the web workflow; refresh the open Bill or Reports page before checking.

## 2026-10-22 — Show the actual transferred amount including tips

- Agent: Codex
- Scope: POS Bill detail, Bill History payment badges, Sales History tip summary, and the Bill History regression guard.
- Decision: keep bill payment and tip accounting separate, but display the actual QR/card amount received as payment plus tip. Bill detail and Bill History also retain the bill/tip breakdown, so a ฿724 bill plus ฿26 tip is visibly a ฿750 transfer.
- Verification: Bill History regression guard, AI protocol guard, TypeScript, full build-enforced regression suite, and production build passed with the frozen Bun lock; merge and live-bundle checks remain for delivery.
- Git: `codex/show-total-qr-received`; exact commit is reported with delivery.
- Delivery: source work only at this entry; no database, payment record, reconciliation calculation, Lovable production, or SUNMI Android change.
- Follow-up: finish validation, merge, publish Lovable, and verify the live Bill and Reports bundles.

## 2026-10-22 — Deliver Sales and Bill History tip visibility

- Agent: Codex
- Scope: production delivery and live verification of the Sales History and Bill History tip display recorded below.
- Decision: publish the read-only tip visibility update without changing any saved payment, sales total, cash payout calculation, database object, or Android package.
- Verification: Lovable synced merge commit `3c30b3b`; the production response identifies deployment `324568de-0e33-4e4a-9771-643616accebf`, and the live Reports bundle contains the QR, card, total, and per-payment tip markers plus the `tip_amount` Bill History query.
- Git: feature commit `a687e8d`; merged to `main` as `3c30b3b` through PR #88.
- Delivery: live at `https://thai-kitchen-buddy.lovable.app`; no production database, Edge Function, or installed SUNMI Android app was changed.
- Follow-up: none for the web workflow; refresh Reports before first use.

## 2026-10-22 — Show tips in Sales and Bill History

- Agent: Codex
- Scope: POS Reports Sales History, Bill History payment badges, and the Bill History regression guard.
- Decision: show QR tips, card tips, and total tips separately from sales in every Sales History period, and show each saved payment tip beside its tender in the Bill History list. Existing sales, tender, payout, and reconciliation calculations remain unchanged.
- Verification: Bill History regression guard, AI protocol guard, TypeScript, full build-enforced regression suite, and production build passed with the frozen Bun lock. Targeted repository lint still reports the existing whole-file Prettier backlog in `reports.tsx`; the focused diff was reviewed without reformatting unrelated code.
- Git: `codex/show-history-tips`; exact commit is reported with delivery.
- Delivery: source work only at this entry; no database, payment record, Lovable production, or SUNMI Android change.
- Follow-up: merge, publish Lovable, and verify the live Sales History and Bill History bundles.

## 2026-10-22 — Deliver Bill History read-only details to production

- Agent: Codex
- Scope: production delivery and live verification of the paid-Bill detail route recorded below.
- Decision: merge the tested read-only Bill History detail screen and publish it to the POS web app without changing payment, checkout, database, or SUNMI Android behavior.
- Verification: the full regression suite and production build passed before merge; the published Reports bundle routes Bill History to `/bill/$billId`, and the published Bill bundle contains the order and payment-detail views.
- Git: feature commit `628d32f`; merged to `main` as `37c765d` through PR #86.
- Delivery: Lovable deployment `6e45a318-dce5-4060-88cd-1de76ab277f9` is live at `https://thai-kitchen-buddy.lovable.app`; the production response identifies that deployment. No production database, Edge Function, or installed SUNMI Android app was changed.
- Follow-up: none for the web workflow; refresh the Reports page before the first live use.

## 2026-10-21 — Open Bill History in a read-only detail screen

- Agent: Codex
- Scope: POS Reports Bill History, a new paid-Bill detail route, and a build-enforced regression guard.
- Decision: replace the Bill History link to the SUNMI-only checkout screen with a separate read-only detail page showing order items, discounts, totals, tender records, cash/change details, tips, and refunds. The payment route and all checkout behavior remain unchanged.
- Verification: dedicated Bill History guard, full regression suite, TypeScript, targeted lint, and production build passed using the frozen Bun lock.
- Git: `codex/bill-history-readonly-detail`; exact commit is reported with delivery.
- Delivery: isolated source work only while the restaurant is open; no production database change, Lovable publication, Edge Function deployment, merge to main, or SUNMI update.
- Follow-up: after closing and owner approval, merge and publish the tested source, then verify one Bill History entry on the live app.

## 2026-10-20 — Shared device PIN production delivery and Android v1.1.90

- Agent: Codex
- Scope: POS bridge function, POS/Live web publication, Android version 1.1.90, and production verification.
- Decision: deploy the merged PIN bridge only after the Manager central function passed; publish POS and Live from the verified GitHub main; package the same application code for SUNMI as v1.1.90.
- Verification: production POS `shared-pin-auth` returned HTTP 200 with `configured=false`, `version=0`, proving the Manager bridge; published POS bundle contains the shared-PIN client; full regression/build and APK certificate/checksum verification are recorded with the release.
- Git: production function used merged source `976d123`; Lovable's preview-only tuple type correction is in `06522ad`; Android release commit is the commit containing this entry.
- Delivery: POS Edge Function deployed to `sbjzbphdjfpjvjbzjuzk`; Lovable deployment `83bd8f6a-4d74-4c5b-bf57-d9bb18ce9db6` published to `https://thai-kitchen-buddy.lovable.app`; Android v1.1.90 released as `LONMOH-POS-v1.1.90.apk` with versionCode 92, the same signing certificate as v1.1.89, and SHA-256 `810b20f1d40eb775a6246ae9102591b1854f312c4b52ca434ffb75c8007d5c1e`.
- Follow-up: set the first shared PIN in Manager, install v1.1.90 on SUNMI, then verify one real POS login and one Live login.

## 2026-10-19 — One shared device PIN for POS, Live and Manager

- Agent: Codex
- Scope: POS authentication provider and login/staff-selection screens, Live route access, central Manager PIN bridge, and a build-enforced regression guard.
- Decision: remove normal email/password entry after initial setup; choose a staff name and use the same owner-controlled 6-digit PIN as Manager. Keep a persistent device session, require the changed PIN once per device, preserve selected staff attribution, rate-limit failed central verification, and keep valid sessions through slow or offline startup.
- Verification: all POS regression guards, TypeScript, targeted lint with no errors, and the production web build passed using the canonical frozen Bun lock.
- Git: `codex/shared-pin-device-login`; exact commit is reported with delivery.
- Delivery: source only at this entry. POS Edge Function, frontend publication, Android release and real POS/Live verification are pending production deployment.
- Follow-up: deploy after the Manager shared-PIN database/function, publish, release Android, and verify one real POS login and one Live login.

## 2026-10-18 — Preserve staff menu availability during Manager publication

- Agent: Codex
- Scope: catalog receiver, POS device catalog refresh, staff menu availability controls, and build-enforced availability regression tests.
- Decision: existing POS menus receive catalog-only UPDATEs that omit both availability fields, so a staff pause or reopen during publication cannot be overwritten by an earlier snapshot. New rows alone receive Manager initial visibility. Missing existing targets fail instead of recreating an open menu. Staff pauses immediately invalidate the device snapshot; active order screens refresh on resume, reconnect and every 30 seconds, with explicit offline warnings and retries.
- Verification: implementation checkpoint; executable isolated Edge Function and device-cache tests added, full regression suite and production build pending.
- Git: `codex/diagnose-menu-publish-availability`; see the commit containing this entry.
- Delivery: source checkpoint only; production function/web/APK deployment and live verification pending. No production menu availability was changed during development.
- Follow-up: finish validation, publish receiver/frontend, and report device delivery separately.

### Availability fix — validated source checkpoint

- The executable receiver tests pass for all POS/QR flag combinations, concurrent staff pause/reopen, repeated publishes, legacy-ID/name matching, new/hidden/SET-child menus, dry runs, denied writes and disappearing target rows. Device tests pass for request sharing, freshness, local pause, stale-response rejection, offline failure/recovery and subsequent same-launch refreshes. The full build-enforced regression suite and production web build pass using the committed `bun.lock` (`bun install --frozen-lockfile`); the older npm lock is out of sync and was left unchanged.
- Repository-wide TypeScript and targeted lint still report pre-existing errors in unchanged reporting/receipt code and an unchanged settings expression. No application dependencies or unrelated generated routing files are included in this fix.
- Direct HTTPS push to the canonical Tony repository is denied for the connected `jeneraeda-del` account. A same-name feature branch was pushed to its GitHub fork and linked as canonical PR #81 so the source is reviewable and shared. Deployment remains pending at this checkpoint.

## 2026-10-17 — Recover confirmed T15 QR payment from close review

- Agent: Codex
- Scope: one production POS order on business day 2026-10-16, its Bill/QR tender, saved Z-report totals, receipt number, and manager-review record
- Decision: Tony confirmed that T15's 2 salted eggs plus 3 rice soups were paid by QR; reconstruct one ฿66 paid Bill and one QR payment through the normal payment/finalization triggers, update only the affected saved Z totals, and retain the original warning as a reviewed audit record
- Verification: authoritative production reads show exactly one ฿66 Bill, exactly one ฿66 QR payment, receipt `LM20261017029`, closed order and shift, Z gross ฿11,296, net ฿11,031, QR ฿7,787, 33 Bills, late QR bucket ฿2,921 across 7 payments, and zero pending close-review records
- Git: `codex/repair-qr-tender-20261016`; see the commit containing this entry
- Delivery: guarded production data repair completed; no application code, schema, Lovable publish, or Android update was required
- Follow-up: if Manager App Daily Sales for 2026-10-16 was imported before this repair, import that POS day again so it receives the corrected totals

## 2026-10-16 — Route Side / Extra items to the kitchen printer

- Agent: Codex
- Scope: POS and customer-QR order ticket routing, Side / Extra category zone assignment, routing regression guard, and Android release
- Decision: make explicit kitchen-zone assignments override legacy name-based front-counter fallbacks and assign `➕ เครื่องเคียง / EXTRA` to Main Kitchen, so its seven side items print in the kitchen while remaining on the counter FOOD checklist
- Verification: dedicated Extra routing guard, full regression suite, production web build, Android build, production category readback, and deployed-asset inspection; physical SUNMI ticket verification remains the exact follow-up below
- Git: PR #78, merge commit `62c52dbe9dbec3dd88846097916b627e65d9c918`
- Delivery: production category mapped to Main Kitchen; Lovable deployment `31eada94-2852-489c-b5a9-0d72487894d3` published from the merge commit; Android v1.1.89 released with matching signing certificate and SHA-256 `58c6c3d530807a9d8832b69790c59af14ff017ac7eab3862d61579be57a4ae3f`; physical SUNMI ticket test remains
- Follow-up: order one Extra item on SUNMI and confirm it prints once in the kitchen and once on the counter FOOD checklist

## 2026-10-13 — Restore confirmed credit-card tender after close review

- Agent: Codex
- Scope: one production POS Bill on business day 2026-10-12, its closed-shift tender summary, and the associated manager-review record
- Decision: the ฿180 Bill and customer payment were confirmed complete, but the payment row was missing; restore one ฿180 card tender, preserve the original Bill total and paid timestamp, update only the closed shift's card-method total, and retain the original mismatch evidence as a reviewed audit record
- Verification: authoritative production reads show Bill paid ฿180, one card payment totaling ฿180, order closed, shift closed with card total ฿180, zero pending close-review records, and no existing 2026-10-12 Daily Sales import in Manager App requiring correction
- Git: `codex/repair-card-tender-20261013`; see the commit containing this entry
- Delivery: guarded production data repair completed; no application code, schema, Lovable publish, Android build, or SUNMI update was required
- Follow-up: none

## 2026-10-10 — Remove duplicate standalone crispy-pork water mimosa

- Agent: Codex
- Scope: POS menu row `b2ce3973-9102-4cbd-8417-99a8e7169f26` linked to the newly added Manager menu `defc5eb1-f513-4bb8-8db7-41ec36208c48`
- Decision: remove the separate ฿108 `ผัดกระเฉดหมูกรอบ` menu at the owner's request and retain the existing ฿69 `ผัดกระเฉดไฟแดง` menu with its two add-on groups, including crispy pork +฿39
- Verification: the removed row had zero order items, menu add-ons, menu ingredients, and emergency price changes; guarded exact-ID deletion returned one row; post-delete production and live QR-menu reads retain ฿69, its two add-on groups, and no ฿108 row
- Git: `codex/remove-crispy-water-mimosa-20261010`; see the commit containing this entry
- Delivery: production POS data updated directly; no schema, web code, Lovable publish, Android build, or SUNMI update required
- Follow-up: none

## 2026-10-09 — Emphasize the Z report sales date

- Agent: Codex
- Scope: printed Z report header and regression guard
- Decision: show the Bangkok business day as a large bilingual `SALES DATE / วันที่ขาย` value, while labeling the later timestamp explicitly as `CLOSED / ปิดกะ`, so an after-midnight close cannot be mistaken for the sales date
- Verification: dedicated Z report header guard, full regression suite, and production build
- Git: `codex/emphasize-z-business-day`; see the commit containing this entry
- Delivery: PR #72 merged; Lovable deployment `0a706489-a56e-4726-b2af-dba9ca2be3c2` published and its live print asset verified; Android v1.1.88 released as `LONMOH-POS-v1.1.88.apk`; SUNMI physical-print verification remains pending
- Follow-up: print one Z report on SUNMI and confirm the date hierarchy on paper

## 2026-10-09 — Simplify the customer receipt layout

- Agent: Codex
- Scope: SUNMI counter receipt, printable/PDF receipt, receipt regression guard, and Android release
- Decision: remove the customer-facing non-VAT disclaimer, label the LM identifier as `เลขที่ใบเสร็จรับเงิน`, and place the customer's Tax ID between the customer name and address
- Verification: customer-receipt regression guard, full regression suite, production build, Android bundle/build, live receipt asset inspection, and v1.1.87 APK manifest/checksum inspection
- Git: PR #70, merge commit `340e1fcd5e6baccacb696e710c02197c929cabac`
- Delivery: merged and published to Lovable production; Android v1.1.87 released as `LONMOH-POS-v1.1.87.apk`; SUNMI physical print remains unverified
- Follow-up: print one customer receipt on SUNMI and confirm the physical layout

## 2026-10-07 — Add searchable customer receipt documents

- Agent: Codex
- Scope: receipt search page, customer and seller receipt records, counter reprint, A4 print/PDF save, navigation, database policy, and Android release
- Decision: reuse each paid Bill's immutable `LMYYYYMMDD001` number; issue only `ใบเสร็จรับเงิน / RECEIPT` while ABOUT TIME CO., LTD. is not VAT registered; lock seller details and let staff enter only customer details
- Verification: dedicated customer-receipt guard, changed-file lint, full regression suite, production web build, live `/receipts` asset inspection, Android build, and v1.1.86 manifest/asset checksum inspection
- Git: PR #68, merge commit `699f19221016d58abb7a299ed3a21113175e2270`
- Delivery: production migration applied and policy/settings verified; Lovable deployment `479312f5-9ae3-447a-ac42-f0e7aa1f0300` published; live route/assets verified; Android v1.1.86 released as `LONMOH-POS-v1.1.86.apk`
- Follow-up: install v1.1.86 on SUNMI and verify one real LM lookup, customer-data save, counter print, and Print / Save PDF on the operating devices

## 2026-10-07 — Keep the Android update action visible

- Agent: Codex
- Scope: GitHub Android release asset, in-app update APK discovery, missing-package feedback, and Android release
- Decision: publish POS APKs as `LONMOH-POS-vX.Y.Z.apk`; also accept exactly one non-Print-Bridge APK so a harmless upload filename mismatch cannot hide the update button
- Verification: dedicated updater regression guard, full regression suite, production web build, Android build, GitHub v1.1.85 asset name/checksum inspection, and live production asset verification
- Git: PR #66, merge commit `c602f957dfee7f4ca9ef6f80cfd03c0fa7abaacd`
- Delivery: v1.1.84 release asset repaired immediately; hardened v1.1.85 merged, Lovable production published, and Android release uploaded as `LONMOH-POS-v1.1.85.apk`
- Follow-up: on SUNMI, tap Check for updates and install v1.1.85; verify the Android installer opens

## 2026-10-06 — Use date-based receipt numbers without separators

- Agent: Codex
- Scope: paid Bill receipt-number allocation, historical receipt identifiers, Bill History example, and Android release
- Decision: use `LMYYYYMMDD001`; derive the date in Bangkok time, reset an atomic sequence to `001` each date, and omit all separators
- Verification: dedicated receipt workflow guard, full regression suite, production web build, Android build, and production database verification: 308 eligible/numbered/distinct, zero invalid formats, zero Bangkok-date mismatches, and unchanged paid-Bill total `฿136,278.00`
- Git: PR #64, merge commit `6c46e3d849a8fc7f031ce6594c68c2070499e904`
- Delivery: production migration applied; Lovable production published and live `LM20261006001` example verified; Android v1.1.84 released
- Follow-up: install the new Android release on SUNMI and verify the next paid receipt plus Bill History search/reprint

## 2026-10-06 — Add permanent receipt numbers and receipt retrieval

- Agent: Codex
- Scope: paid Bills, counter receipts, Bill History search, reprint, and email handoff
- Decision: assign one immutable `LM-########` number in PostgreSQL when a real Bill becomes paid; preserve the existing durable print path; allow all-history lookup by receipt number and prepare a complete receipt email in the device mail app
- Verification: dedicated receipt workflow guard, full regression suite, production web build, and Android build
- Git: PR #62, merge commit `7c5c5d13a495afdaac7e779496d6b49ffe07f83a`
- Delivery: production migration applied and verified for 307 paid Bills with zero duplicate/missing numbers; Lovable production published and live assets verified; Android v1.1.83 released
- Follow-up: install v1.1.83 on SUNMI and verify one new checkout, receipt-number search, reprint, and device email handoff; Thai Full Tax Invoice remains separate because it requires customer legal name/address/Tax ID and statutory invoice rules

## 2026-10-05 — Keep loyalty and payment on SUNMI only

- Agent: Codex
- Scope: customer QR menu, Crew bill requests, SUNMI checkout, legacy customer-loyalty RPC permissions, and Android release
- Decision: customer phones can order only; Crew can manage orders and request a bill; member lookup/signup, reward selection and payment render only in the native SUNMI app; point redemption and earning remain finalized atomically after successful payment
- Verification: dedicated terminal-only loyalty guard, full regression suite, web build, and Android build
- Git: `codex/loyalty-terminal-safety`; see the commits containing this entry
- Delivery: PR #60 merged, production RPC permissions restricted, Lovable production published and customer QR/API verified live; Android v1.1.82 released
- Follow-up: install v1.1.82 on SUNMI and verify native member lookup, point selection, and checkout on the device

## 2026-10-05 — Complete fully collected loyalty Bills safely

- Agent: Codex
- Scope: POS payment completion, customer points-member linkage, and database invariant
- Decision: complete checkout from the actual remaining balance, show the collected amount instead of zero, preserve a customer reservation when reconnecting its original member, and reject future points redemptions without a member link
- Verification: reproduced Table T10 as subtotal ฿288, points discount ฿100, QR paid ฿188, remaining ฿0 with Bill still open; dedicated regression guard and full production build passed
- Git: `codex/fix-paid-checkout-completion`; see the commits containing this entry
- Delivery: PR #58 merged, Lovable production published, database trigger installed, affected T10 member link repaired; Android v1.1.81 prepares the same fix for SUNMI
- Follow-up: complete the repaired T10 checkout and install v1.1.81 on SUNMI

## 2026-10-05 — Unify member and loyalty discounts in POS reporting

- Agent: Codex
- Scope: Z close/reprint, dashboard totals, discount and gross detail, and Manager App daily-summary export
- Decision: use one shared MB Discount calculation for both manual member discounts and loyalty-point redemption baht values; historical Z reprints rebuild this classification from authoritative closed bills
- Verification: member-discount regression guard, full regression suite, and production build passed
- Git: `codex/fix-z-member-discount`, PR #56; see the commits containing this entry
- Delivery: PR #56 merged and Lovable production published; Android v1.1.80 prepares the same fix for SUNMI
- Follow-up: install v1.1.80 on SUNMI and verify the 2026-10-04 Z reprint shows MB Discount ฿700

## 2026-10-04 — Shared Codex/Claude safety protocol installed

- Agent: Codex
- Scope: repository instructions, shared coordination protocol, and build-time instruction guard
- Decision: make Git history and this protocol the shared source of truth for Tony, the manager, Codex, and Claude Code
- Verification: `npm run guard:ai-protocol` and production build
- Git: see the commit that introduced this entry
- Delivery: repository workflow only; no POS behavior or production data changed
- Follow-up: none

## 2026-11-11 — Scope LONMOH bootstrap rules to this repository

- Agent: Codex
- Scope: repository instructions only
- Decision: move the POS-specific remote, preflight command, clean-worktree, and protocol-marker requirements out of Tony's global Codex instructions and make them explicit in this repository's `AGENTS.md`
- Verification: `npm run guard:ai-protocol`
- Delivery: repository workflow only; no POS behavior, app build, deployment, or production data changed
- Follow-up: none

## 2026-12-29 — Soft-remove employees instead of hard delete

- Agent: Lovable
- Scope: database only — `drizzle/migrations/0010_soft_remove_staff.sql` (`staff.removed_at`, `delete_staff`, `list_archived_staff_profiles`, `set_staff_active`)
- Decision: `delete_staff` never deletes the row; it rejects employees with unpaid staff tab charges (amount shown, EN/TH) and the last active non-removed admin, otherwise sets `active = false, removed_at = now()`. Removed employees are hidden from the Inactive/Resigned list and cannot be reactivated. `list_staff()` is unchanged so historical names still resolve
- Verification: migration applied to the POS database; column and the three function definitions read back; no staff row marked removed, no data backfilled
- Delivery: database migration applied; no UI code changed, no frontend publish, no Android release
- Follow-up: owner to verify removing an employee in Settings > Staff on a real device
