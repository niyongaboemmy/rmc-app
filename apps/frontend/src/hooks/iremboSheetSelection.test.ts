import { resyncSheetSelection, resyncSheetWhenItOpens } from './iremboSheetSelection';

/**
 * A stand-in for IremboPay's sheet, built the way theirs is: radio rows inside a
 * box whose `onchange` copies the ticked row into a variable that outlives it.
 */
let remembered: string;
function openSheet(ticked = 'irembopay-momo'): HTMLElement {
  const box = document.createElement('div');
  box.className = 'sheet';
  for (const value of ['irembopay-momo', 'irembopay-momo-airtel', 'irembopay-card']) {
    const row = document.createElement('input');
    row.type = 'radio';
    row.name = 'irembopay-payment_option';
    row.value = value;
    row.checked = value === ticked;
    box.appendChild(row);
  }
  box.onchange = () => {
    remembered = box.querySelector<HTMLInputElement>('input:checked')!.value;
  };
  document.body.appendChild(box);
  return box;
}

describe('IremboPay sheet selection', () => {
  const realWidth = window.innerWidth;
  const setWidth = (width: number) =>
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });

  beforeEach(() => {
    jest.useFakeTimers();
    setWidth(1280);
    remembered = 'irembopay-momo';
  });

  afterEach(() => {
    jest.useRealTimers();
    setWidth(realWidth);
    document.body.innerHTML = '';
  });

  describe('resyncSheetSelection', () => {
    it('makes the sheet forget a method chosen before it was reopened', () => {
      // The payer looked at the card option, closed the sheet, and came back.
      remembered = 'irembopay-card';
      openSheet('irembopay-momo');

      expect(resyncSheetSelection()).toBe(true);
      expect(remembered).toBe('irembopay-momo');
    });

    it('follows the row that is ticked, whichever network it is', () => {
      remembered = 'irembopay-momo';
      openSheet('irembopay-momo-airtel');

      resyncSheetSelection();

      expect(remembered).toBe('irembopay-momo-airtel');
    });

    it('leaves a card form alone', () => {
      remembered = 'irembopay-card';
      const box = openSheet('irembopay-card');
      const changed = jest.fn();
      box.addEventListener('change', changed);

      expect(resyncSheetSelection()).toBe(false);
      expect(changed).not.toHaveBeenCalled();
    });

    it('does nothing when there is no sheet, or IremboPay has renamed its rows', () => {
      expect(resyncSheetSelection()).toBe(false);

      const other = document.createElement('input');
      other.type = 'radio';
      other.name = 'payment-option';
      other.checked = true;
      document.body.appendChild(other);
      expect(resyncSheetSelection()).toBe(false);
    });
  });

  describe('resyncSheetWhenItOpens', () => {
    it('waits for the sheet, which opens only after the invoice is looked up', () => {
      remembered = 'irembopay-card';
      resyncSheetWhenItOpens();

      jest.advanceTimersByTime(1500);
      expect(remembered).toBe('irembopay-card'); // nothing to sync yet

      openSheet();
      jest.advanceTimersByTime(300);
      expect(remembered).toBe('irembopay-momo');
    });

    it('acts once, so it never overrides what the payer picks afterwards', () => {
      resyncSheetWhenItOpens();
      const box = openSheet();
      jest.advanceTimersByTime(300);

      const changed = jest.fn();
      box.addEventListener('change', changed);
      jest.advanceTimersByTime(60_000);

      expect(changed).not.toHaveBeenCalled();
    });

    it('ignores a sheet that was already on the page and waits for the new one', () => {
      const old = openSheet();
      remembered = 'irembopay-card';
      resyncSheetWhenItOpens();

      jest.advanceTimersByTime(1000);
      expect(remembered).toBe('irembopay-card');

      old.remove();
      openSheet();
      jest.advanceTimersByTime(300);
      expect(remembered).toBe('irembopay-momo');
    });

    it('stops waiting when told to, and by itself when no sheet ever opens', () => {
      remembered = 'irembopay-card';
      const stop = resyncSheetWhenItOpens();
      stop();
      openSheet();
      jest.advanceTimersByTime(1000);
      expect(remembered).toBe('irembopay-card');

      document.body.innerHTML = '';
      resyncSheetWhenItOpens({ timeoutMs: 2000 });
      jest.advanceTimersByTime(2500);
      openSheet(); // far too late: this is not the sheet that was asked for
      jest.advanceTimersByTime(1000);
      expect(remembered).toBe('irembopay-card');
    });

    it("stays out of the sheet's phone layout, where a method must be tapped first", () => {
      setWidth(390);
      remembered = 'irembopay-card';
      resyncSheetWhenItOpens();
      openSheet();
      jest.advanceTimersByTime(1000);

      expect(remembered).toBe('irembopay-card');
    });
  });
});
