/**
 * Keeps IremboPay's payment sheet in step with what it shows.
 *
 * The sheet remembers the payment method a payer last clicked in a variable
 * that outlives the sheet itself. Closed and opened again in the same visit, it
 * shows "MTN Mobile Money" ticked, as it always does — while still holding the
 * earlier choice. A payer who looked at the card option and then pays by MTN
 * sends a request with no provider and is told "paymentProvider is required";
 * one who looked at Airtel has their MTN number sent to Airtel. Clicking the
 * MTN row is no way out: it is already ticked, so for the sheet nothing changed.
 *
 * Reproduced on 2026-12-22 against IremboPay's production script
 * (dashboard.irembopay.com/assets/payment/inline.js): fresh sheet → MTN sent;
 * card row, close, reopen → provider missing; after the event below → MTN sent.
 *
 * The sheet updates that variable whenever its selection changes, so this
 * announces a change on the row it already shows as ticked — what a payer would
 * do by clicking another row and coming back. If IremboPay renames these
 * elements the selector matches nothing and this quietly does nothing.
 */

const OPTION = 'input[name="irembopay-payment_option"]';

/**
 * Below this width the sheet is a two-step list: nothing can be paid until a
 * method is tapped, and the tap sets the variable. It cannot go stale there.
 * (The same breakpoint the sheet itself switches layout at.)
 */
const SHEET_DESKTOP_MIN_WIDTH = 750;

/**
 * Makes the sheet's remembered method match its ticked row.
 * Returns whether it found a row to announce.
 */
export function resyncSheetSelection(root: ParentNode = document): boolean {
  const ticked = root.querySelector<HTMLInputElement>(`${OPTION}:checked`);
  // Only the Mobile Money rows read the remembered method when paying. A card
  // or bank row is left alone: announcing a change there would restart its form.
  if (!ticked || !ticked.value.startsWith('irembopay-momo')) return false;
  ticked.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/**
 * Waits for the sheet that was just asked for to appear, then re-syncs it.
 * Call right after `IremboPay.initiate`. Returns a function that stops waiting.
 */
export function resyncSheetWhenItOpens({
  timeoutMs = 30_000,
  intervalMs = 250,
}: { timeoutMs?: number; intervalMs?: number } = {}): () => void {
  if (typeof window === 'undefined' || window.innerWidth < SHEET_DESKTOP_MIN_WIDTH) {
    return () => undefined;
  }

  // Rows already on the page belong to a sheet that is on its way out, not to
  // the one being opened.
  const before = new Set(document.querySelectorAll(OPTION));
  const deadline = Date.now() + timeoutMs;

  const timer = window.setInterval(() => {
    const opened = Array.from(document.querySelectorAll(OPTION)).some((row) => !before.has(row));
    if (opened) {
      window.clearInterval(timer);
      try {
        resyncSheetSelection();
      } catch {
        // Never let a courtesy to the sheet break the payment it is there for.
      }
    } else if (Date.now() > deadline) {
      // The sheet never opened (the invoice was refused, say). Nothing to do.
      window.clearInterval(timer);
    }
  }, intervalMs);

  return () => window.clearInterval(timer);
}
