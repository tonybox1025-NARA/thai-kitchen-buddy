/**
 * Per-device print preferences (localStorage).
 *
 * These are read at render time by the raster composer, so a single switch on
 * the printing device governs every ticket it renders — POS-placed orders, crew
 * reprints and QR orders all flow through the same `buildKitchen`. Stored per
 * device (not in the DB), so set it on each SUNMI that drives a printer.
 */

const BURMESE_KEY = "print_burmese";

/** Whether the Burmese (name_my) line prints on kitchen/front tickets. Defaults ON. */
export function printBurmeseEnabled(): boolean {
  try {
    return localStorage.getItem(BURMESE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setPrintBurmeseEnabled(on: boolean): void {
  try {
    localStorage.setItem(BURMESE_KEY, on ? "on" : "off");
  } catch {
    /* ignore (SSR / storage disabled) */
  }
}
