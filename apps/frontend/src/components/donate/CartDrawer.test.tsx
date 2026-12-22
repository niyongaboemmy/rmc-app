import { render, screen, waitFor, fireEvent, act, configure } from '@testing-library/react';
import { CartDrawer } from './CartDrawer';
import type { CartItem } from './donateData';
import type { DonationSummary } from './SuccessState';

// Each test drives a whole checkout — drawer, payment widget, popup — through
// role queries, which are slow in jsdom. On a busy worker the defaults (1 s a
// query, 5 s a test) run out before the component has done anything wrong.
jest.setTimeout(30_000);
configure({ asyncUtilTimeout: 5_000 });

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const donateCart = jest.fn();
jest.mock('@/lib/donationsApi', () => ({
  donationsApi: { donateCart: (...args: unknown[]) => donateCart(...args) },
}));

const getPaymentStatus = jest.fn();
jest.mock('@/lib/paymentSettingsApi', () => ({
  paymentSettingsApi: {
    getPublicPaymentConfig: () => Promise.resolve({ supportsWidget: true }),
    getPaymentStatus: (...args: unknown[]) => getPaymentStatus(...args),
  },
}));

const SCHOLARSHIP: CartItem = {
  id: 'scholarship',
  category: 'dawah',
  categoryTitle: 'Dawah',
  fundKey: 'scholarship',
  label: 'RMC Annual Scholarship Awards Ceremony',
  campaignSlug: 'scholarship-awards',
  amount: 200,
};
const ORPHANS: CartItem = {
  id: 'orphans',
  category: 'sadaqah',
  categoryTitle: 'Sadaqah',
  fundKey: 'orphans',
  label: 'Orphan Care',
  campaignSlug: null,
  amount: 500,
};

/** The invoice the backend raises for one press of "Pay". */
function invoice(n: number) {
  return {
    donations: [{ id: `donation-${n}`, status: 'pending' }],
    transactionId: `DON-${n}`,
    invoiceNumber: `88000000000${n}`,
    paymentLinkUrl: null,
    publicKey: 'pk_test',
    widgetScriptUrl: 'https://dashboard.sandbox.irembopay.com/assets/payment/inline.js',
    message: '',
  };
}

type WidgetCallback = (err?: unknown) => void;

/** Stands in for IremboPay's hosted sheet: records each open, lets a test "pay". */
function installWidget() {
  const opened: string[] = [];
  let callback: WidgetCallback | undefined;
  (window as unknown as { IremboPay?: unknown }).IremboPay = {
    initiate: (opts: { invoiceNumber: string; callback: WidgetCallback }) => {
      opened.push(opts.invoiceNumber);
      callback = opts.callback;
    },
    locale: { EN: 'en' },
  };
  const observer = new MutationObserver(() => {
    document.querySelectorAll('script').forEach((s) => s.dispatchEvent(new Event('load')));
  });
  observer.observe(document.body, { childList: true, subtree: true });

  return {
    opened,
    /** The payer completes the payment of `invoiceNumber` inside the sheet. */
    payerPays: async (invoiceNumber: string) => {
      await waitFor(() => expect(opened[opened.length - 1]).toBe(invoiceNumber));
      await act(async () => {
        callback?.();
      });
    },
    stop: () => observer.disconnect(),
  };
}

function setup(items: CartItem[]) {
  const onSuccess = jest.fn<void, [DonationSummary]>();
  const base = {
    open: true,
    onClose: jest.fn(),
    currency: 'RWF',
    niyyahLabel: 'Sadaqah Jariyah',
    niyyah: 'sadaqah_jariyah',
    locale: 'en',
    onRemove: jest.fn(),
    onSuccess,
  };
  const total = (list: CartItem[]) => list.reduce((sum, it) => sum + it.amount, 0);
  const view = render(<CartDrawer {...base} items={items} total={total(items)} />);
  return {
    onSuccess,
    /** What DonatePageClient does when the basket changes. */
    setBasket: (next: CartItem[]) =>
      view.rerender(<CartDrawer {...base} items={next} total={total(next)} />),
  };
}

const payButton = (amount: string) => screen.findByRole('button', { name: `Pay RWF ${amount}` });

describe('CartDrawer checkout through the payment widget', () => {
  let widget: ReturnType<typeof installWidget>;

  beforeEach(() => {
    donateCart.mockReset();
    getPaymentStatus.mockReset();
    getPaymentStatus.mockResolvedValue({ status: 'SUCCESSFUL' });
    widget = installWidget();
  });
  afterEach(() => widget.stop());

  it('reports what was paid: the amount, the items and the payment reference', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    const { onSuccess } = setup([SCHOLARSHIP]);

    fireEvent.click(await payButton('200'));
    await widget.payerPays('880000000001');
    fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));

    expect(onSuccess).toHaveBeenCalledTimes(1);
    const summary = onSuccess.mock.calls[0][0];
    // The widget path never recorded the total, so the popup, the thank-you
    // page and the receipt all announced a gift of "RWF 0".
    expect(summary.total).toBe(200);
    expect(summary.items).toEqual([SCHOLARSHIP]);
    expect(summary.reference).toBe('DON-1');
    expect(summary.invoiceNumber).toBe('880000000001');
    expect(summary.methodName).toBe('receipt.methodOnline');
  });

  it('shows the paid amount in the confirmation popup', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    setup([SCHOLARSHIP]);

    fireEvent.click(await payButton('200'));
    await widget.payerPays('880000000001');

    await screen.findByRole('button', { name: /^Continue/ });
    expect(screen.getByText('Your donation of').nextElementSibling).toHaveTextContent('RWF 200');
  });

  it('raises a new invoice for a second gift instead of reusing the paid one', async () => {
    donateCart.mockResolvedValueOnce(invoice(1)).mockResolvedValueOnce(invoice(2));
    const { onSuccess, setBasket } = setup([SCHOLARSHIP]);

    fireEvent.click(await payButton('200'));
    await widget.payerPays('880000000001');
    fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));
    expect(onSuccess).toHaveBeenCalledTimes(1);

    // The page empties the cart; the donor gives again without reloading.
    setBasket([]);
    setBasket([ORPHANS]);

    // The drawer stays mounted between gifts. Holding on to the first invoice
    // reopened it here, IremboPay answered "already paid", and the second gift
    // was announced as received with nothing charged.
    fireEvent.click(await payButton('500'));
    await waitFor(() => expect(widget.opened).toEqual(['880000000001', '880000000002']));
    expect(donateCart).toHaveBeenCalledTimes(2);
    expect(onSuccess).toHaveBeenCalledTimes(1);

    await widget.payerPays('880000000002');
    fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));
    expect(onSuccess).toHaveBeenCalledTimes(2);
    expect(onSuccess.mock.calls[1][0]).toMatchObject({
      total: 500,
      reference: 'DON-2',
      invoiceNumber: '880000000002',
      items: [ORPHANS],
    });
  });

  it('drops an unpaid invoice once the basket it was raised for changes', async () => {
    donateCart.mockResolvedValueOnce(invoice(1)).mockResolvedValueOnce(invoice(2));
    const { setBasket } = setup([SCHOLARSHIP]);

    fireEvent.click(await payButton('200'));
    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));

    // Still unpaid, and now the donor wants to give more.
    setBasket([{ ...SCHOLARSHIP, amount: 5000 }]);

    fireEvent.click(await payButton('5,000'));
    await waitFor(() => expect(widget.opened).toEqual(['880000000001', '880000000002']));
    expect(donateCart).toHaveBeenLastCalledWith(
      [expect.objectContaining({ amount: 5000 })],
      'card',
    );
  });

  it('keeps an invoice whose payment is being confirmed, and receipts what it charged', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    let answer: (value: { status: 'SUCCESSFUL' }) => void = () => undefined;
    getPaymentStatus.mockReset();
    getPaymentStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { onSuccess, setBasket } = setup([SCHOLARSHIP]);

    fireEvent.click(await payButton('200'));
    await widget.payerPays('880000000001');
    await screen.findByText(/Confirming your payment/);

    // The money has left the donor's account; the basket changes underneath.
    setBasket([{ ...SCHOLARSHIP, amount: 5000 }]);
    expect(screen.queryByRole('button', { name: /^Pay RWF/ })).not.toBeInTheDocument();

    await act(async () => answer({ status: 'SUCCESSFUL' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));

    expect(donateCart).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0]).toMatchObject({
      total: 200,
      reference: 'DON-1',
      items: [SCHOLARSHIP],
    });
  });
});
