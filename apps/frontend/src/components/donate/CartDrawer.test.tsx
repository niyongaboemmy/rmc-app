import { render, screen, waitFor, fireEvent, act, configure } from '@testing-library/react';
import { CartDrawer } from './CartDrawer';
import type { CartItem } from './donateData';
import type { DonationSummary } from './SuccessState';

// Each test drives a whole checkout — drawer, prompt or payment sheet, hand-off
// — through role queries, which are slow in jsdom. On a busy worker the
// defaults (1 s a query, 5 s a test) run out before the component has done
// anything wrong.
jest.setTimeout(30_000);
configure({ asyncUtilTimeout: 5_000 });

// Renders a message as its key, with any values after it, so a test can tell
// which message was shown and what it was told: `cart.payMomo(RWF 200)`.
jest.mock('next-intl', () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join(', ')})` : key;
  return { useTranslations: () => t };
});

const donateCart = jest.fn();
const checkStatus = jest.fn();
const resendCartPrompt = jest.fn();
jest.mock('@/lib/donationsApi', () => ({
  donationsApi: {
    donateCart: (...args: unknown[]) => donateCart(...args),
    checkStatus: (...args: unknown[]) => checkStatus(...args),
    resendCartPrompt: (...args: unknown[]) => resendCartPrompt(...args),
  },
}));

const getPaymentStatus = jest.fn();
// What the live gateway reports: a hosted sheet, and prompts to a phone.
const LIVE_GATEWAY = { supportsWidget: true, supportsMomoPush: true };
let mockGateway = LIVE_GATEWAY;
jest.mock('@/lib/paymentSettingsApi', () => ({
  paymentSettingsApi: {
    getPublicPaymentConfig: () => Promise.resolve(mockGateway),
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

/** The invoice the backend raises for one request to pay. */
function invoice(n: number, extra: { promptSent?: boolean } = {}) {
  return {
    donations: [{ id: `donation-${n}`, status: 'pending' }],
    transactionId: `DON-${n}`,
    invoiceNumber: `88000000000${n}`,
    paymentLinkUrl: null,
    publicKey: 'pk_test',
    widgetScriptUrl: 'https://dashboard.sandbox.irembopay.com/assets/payment/inline.js',
    message: '',
    ...extra,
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

function setup(items: CartItem[], currency = 'RWF') {
  const onSuccess = jest.fn<void, [DonationSummary]>();
  const base = {
    open: true,
    onClose: jest.fn(),
    currency,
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

const typePhone = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('7XXXXXXXX'), { target: { value } });
/** The main button with Mobile Money chosen: a prompt to the number in the field. */
const momoButton = (amount: string) =>
  screen.findByRole('button', { name: `cart.payMomo(RWF ${amount})` });
/** The main button with card chosen: IremboPay's sheet. */
const cardButton = (amount: string) =>
  screen.findByRole('button', { name: `cart.payCard(RWF ${amount})` });
/** The two ways to pay, offered side by side at the top of the payment column. */
const momoOption = () => screen.findByRole('radio', { name: /methods\.momo\.title/ });
const cardOption = () => screen.findByRole('radio', { name: /cart\.methodCard/ });
/** The donor picks "Card or bank" and presses Pay. */
const payInSheet = async (amount = '200') => {
  fireEvent.click(await cardOption());
  const pay = await cardButton(amount);
  // Inside act, so the request the press starts is answered before this
  // returns — not in the gap before the caller's next query.
  await act(async () => {
    fireEvent.click(pay);
  });
};
/** On the waiting screen the sheet is a fallback, offered as a button of its own. */
const anotherWayButton = () => screen.findByRole('button', { name: 'cart.payOther' });

let widget: ReturnType<typeof installWidget>;

beforeEach(() => {
  donateCart.mockReset();
  checkStatus.mockReset();
  checkStatus.mockResolvedValue({ status: 'pending' });
  resendCartPrompt.mockReset();
  getPaymentStatus.mockReset();
  getPaymentStatus.mockResolvedValue({ status: 'SUCCESSFUL' });
  mockGateway = LIVE_GATEWAY;
  widget = installWidget();
});
afterEach(() => widget.stop());

// As a pale second button under "Pay with Mobile Money", the card option went
// unseen: donors took the site for Mobile Money only.
describe('CartDrawer choice of payment method', () => {
  it('offers Mobile Money and card side by side, each naming what it accepts', async () => {
    setup([SCHOLARSHIP]);

    const momo = await momoOption();
    const card = await cardOption();
    expect(momo).toBeChecked();
    expect(card).not.toBeChecked();
    expect(momo).toHaveAccessibleName(/MTN MoMo.*Airtel Money/);
    expect(card).toHaveAccessibleName(/Visa.*Mastercard.*Bank transfer/);
    // A network a prompt already reaches is not repeated under card.
    expect(card).not.toHaveAccessibleName(/MTN|Airtel/);
    // One group, so a screen reader announces the pair as a choice.
    expect(screen.getByRole('group', { name: 'cart.paymentMethod' })).toContainElement(card);
  });

  it('has one Pay button, which follows the choice', async () => {
    setup([SCHOLARSHIP]);

    expect(await momoButton('200')).toBeEnabled();
    expect(screen.getByPlaceholderText('7XXXXXXXX')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^cart\.payCard/ })).not.toBeInTheDocument();

    fireEvent.click(await cardOption());

    expect(await cardButton('200')).toBeEnabled();
    expect(await cardOption()).toBeChecked();
    expect(screen.queryByRole('button', { name: /^cart\.payMomo/ })).not.toBeInTheDocument();
    // Card needs no number, so none is asked for; the donor is told where they pay.
    expect(screen.queryByPlaceholderText('7XXXXXXXX')).not.toBeInTheDocument();
    expect(screen.getByText('cart.methodCardHint')).toBeInTheDocument();
    // The pale second button is gone: the choice above replaces it.
    expect(screen.queryByRole('button', { name: 'cart.payOther' })).not.toBeInTheDocument();
  });

  it('keeps the number typed for Mobile Money while the donor looks at card', async () => {
    setup([SCHOLARSHIP]);
    await momoOption();

    typePhone('0780313348');
    fireEvent.click(await cardOption());
    fireEvent.click(await momoOption());

    // The field shows the number without its leading zero, after the +250.
    expect(screen.getByPlaceholderText('7XXXXXXXX')).toHaveValue('780313348');
  });

  // What went wrong with a prompt says nothing about paying by card.
  it('drops a Mobile Money error once the donor chooses card', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: false }));
    setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));
    await screen.findByText('cart.promptNotSent(0780313348, RWF 200)');

    fireEvent.click(await cardOption());

    expect(screen.queryByText(/^cart\.promptNotSent/)).not.toBeInTheDocument();
    expect(await cardButton('200')).toBeEnabled();
  });

  it('cannot be changed while a request is on its way', async () => {
    let answer: (value: ReturnType<typeof invoice>) => void = () => undefined;
    donateCart.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    setup([SCHOLARSHIP]);

    fireEvent.click(await cardOption());
    fireEvent.click(await cardButton('200'));

    expect(await momoOption()).toBeDisabled();
    expect(await cardOption()).toBeDisabled();

    await act(async () => answer(invoice(1)));
    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));
  });

  // A gateway with no hosted sheet: there is nothing to choose between.
  it('offers no choice when a prompt is the only way to pay', async () => {
    mockGateway = { supportsWidget: false, supportsMomoPush: true };
    setup([SCHOLARSHIP]);

    expect(await momoButton('200')).toBeEnabled();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('7XXXXXXXX')).toBeInTheDocument();
  });
});

describe('CartDrawer checkout with Mobile Money', () => {
  it('prompts the number typed in the drawer and goes straight to the thank-you page', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: true }));
    let approve: (value: { status: string }) => void = () => undefined;
    checkStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        approve = resolve;
      }),
    );
    const { onSuccess } = setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));

    // One request, to the number they gave, with no sheet to retype it in.
    await screen.findByText('Approve on your phone');
    expect(screen.getByText('0780313348')).toBeInTheDocument();
    expect(donateCart).toHaveBeenCalledTimes(1);
    expect(donateCart).toHaveBeenCalledWith(
      [expect.objectContaining({ amount: 200, donorPhone: '+250780313348', paymentMethod: 'momo' })],
      'momo',
    );
    expect(widget.opened).toEqual([]);
    expect(onSuccess).not.toHaveBeenCalled();

    // The donor approves on their phone; the backend confirms.
    await act(async () => approve({ status: 'completed' }));

    // No popup and no countdown in between.
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess.mock.calls[0][0]).toMatchObject({
      total: 200,
      items: [SCHOLARSHIP],
      reference: 'DON-1',
      invoiceNumber: '880000000001',
      // A real payment reference: the receipt may carry a QR code that verifies it.
      verifiable: true,
      methodName: 'methods.momo.title',
      donorPhone: '+250780313348',
    });
  });

  it('takes an Airtel number as well as an MTN one', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: true }));
    setup([SCHOLARSHIP]);

    typePhone('0731234567');
    fireEvent.click(await momoButton('200'));

    await screen.findByText('Approve on your phone');
    expect(donateCart).toHaveBeenCalledWith(
      [expect.objectContaining({ donorPhone: '+250731234567' })],
      'momo',
    );
  });

  // An invoice for a number that cannot be prompted is a pending donation that
  // nobody will ever pay.
  it('raises no invoice until it has a number a prompt can reach', async () => {
    setup([SCHOLARSHIP]);

    fireEvent.click(await momoButton('200'));
    expect(await screen.findByText('cart.phoneRequired')).toBeInTheDocument();

    typePhone('0751234567');
    fireEvent.click(await momoButton('200'));
    expect(await screen.findByText('cart.phoneInvalid')).toBeInTheDocument();

    typePhone('078031334');
    fireEvent.click(await momoButton('200'));
    expect(await screen.findByText('cart.phoneInvalid')).toBeInTheDocument();

    expect(donateCart).not.toHaveBeenCalled();
  });

  // A wallet that cannot cover the amount, a wrong number, a network that would
  // not take it: the invoice exists but nothing reaches the phone. "Approve on
  // your phone" would be an instruction nobody can follow.
  it('says the request was not sent instead of waiting for an approval', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: false }));
    const { onSuccess } = setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));

    expect(
      await screen.findByText('cart.promptNotSent(0780313348, RWF 200)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Approve on your phone')).not.toBeInTheDocument();
    expect(checkStatus).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    // Both ways to pay are still there.
    expect(await momoButton('200')).toBeEnabled();
    expect(await cardOption()).toBeEnabled();
  });

  it('opens the unpaid invoice in the sheet rather than raising a second one', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: false }));
    const { onSuccess } = setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));
    await screen.findByText('cart.promptNotSent(0780313348, RWF 200)');

    await payInSheet();
    await widget.payerPays('880000000001');

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(donateCart).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0]).toMatchObject({
      total: 200,
      reference: 'DON-1',
      invoiceNumber: '880000000001',
      // Paid in the sheet, so the method is whatever was picked there.
      methodName: 'receipt.methodOnline',
    });
  });

  it('offers the sheet while waiting for the phone, on the same invoice', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: true }));
    setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));
    await screen.findByText('Approve on your phone');

    fireEvent.click(await anotherWayButton());

    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));
    expect(donateCart).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Approve on your phone')).not.toBeInTheDocument();
  });

  // The invoice records who gave. Reused after the donor edits their details,
  // it would carry the old ones.
  it('raises a new invoice for the sheet once the donor has changed their details', async () => {
    donateCart
      .mockResolvedValueOnce(invoice(1, { promptSent: false }))
      .mockResolvedValueOnce(invoice(2));
    setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));
    await screen.findByText('cart.promptNotSent(0780313348, RWF 200)');

    fireEvent.change(screen.getByPlaceholderText('cart.namePlaceholder'), {
      target: { value: 'Amina Uwase' },
    });
    await payInSheet();

    await waitFor(() => expect(widget.opened).toEqual(['880000000002']));
    expect(donateCart).toHaveBeenLastCalledWith(
      [expect.objectContaining({ donorName: 'Amina Uwase' })],
      'card',
    );
  });

  // Deployed ahead of the backend, the page gets no `promptSent` at all. That
  // backend did send the prompt, so silence must not read as "not sent".
  it('waits for the phone when the backend does not say whether it sent the prompt', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));

    await screen.findByText('Approve on your phone');
    expect(checkStatus).toHaveBeenCalledWith('donation-1');
  });

  describe('asking again', () => {
    /** A donor who has asked for a prompt and is looking at "approve on your phone". */
    async function waitingForPhone(first = invoice(1, { promptSent: true })) {
      donateCart.mockResolvedValueOnce(first);
      const view = setup([SCHOLARSHIP]);
      typePhone('0780313348');
      fireEvent.click(await momoButton('200'));
      return view;
    }
    const resend = () =>
      fireEvent.click(screen.getByRole('button', { name: /Resend payment request/ }));

    // Each retry used to raise a new invoice: two live prompts for one gift,
    // and a donor who approved both — the slow one, then the one they asked
    // for — was charged twice.
    it('prompts again for the same invoice rather than raising a second one', async () => {
      resendCartPrompt.mockResolvedValueOnce({ status: 'pending', promptSent: true });
      await waitingForPhone();
      await screen.findByText('Approve on your phone');

      resend();

      await waitFor(() => expect(resendCartPrompt).toHaveBeenCalledWith('DON-1'));
      await screen.findByText('Approve on your phone');
      expect(donateCart).toHaveBeenCalledTimes(1);
    });

    // The donor's own case: the wallet was short, they topped it up, and
    // pressed Pay again.
    it('retries a request that was not sent on the invoice it was for', async () => {
      resendCartPrompt.mockResolvedValueOnce({ status: 'pending', promptSent: true });
      await waitingForPhone(invoice(1, { promptSent: false }));
      await screen.findByText('cart.promptNotSent(0780313348, RWF 200)');

      fireEvent.click(await momoButton('200'));

      await screen.findByText('Approve on your phone');
      expect(resendCartPrompt).toHaveBeenCalledWith('DON-1');
      expect(donateCart).toHaveBeenCalledTimes(1);
      expect(checkStatus).toHaveBeenCalledWith('donation-1');
    });

    it('says so again when the retry is not sent either', async () => {
      resendCartPrompt.mockResolvedValueOnce({ status: 'pending', promptSent: false });
      await waitingForPhone();
      await screen.findByText('Approve on your phone');

      resend();

      await screen.findByText('cart.promptNotSent(0780313348, RWF 200)');
      expect(screen.queryByText('Approve on your phone')).not.toBeInTheDocument();
      expect(donateCart).toHaveBeenCalledTimes(1);
    });

    it('thanks the donor when the first prompt turns out to have been approved', async () => {
      resendCartPrompt.mockResolvedValueOnce({ status: 'completed', promptSent: false });
      const { onSuccess } = await waitingForPhone();
      await screen.findByText('Approve on your phone');
      checkStatus.mockResolvedValue({ status: 'completed' });

      resend();

      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(onSuccess.mock.calls[0][0]).toMatchObject({ total: 200, reference: 'DON-1' });
      expect(donateCart).toHaveBeenCalledTimes(1);
    });

    // The first invoice was recorded against the first number. A prompt for it
    // would go to the phone the donor has just said is not theirs.
    it('raises a new invoice once the donor has corrected their number', async () => {
      await waitingForPhone(invoice(1, { promptSent: false }));
      await screen.findByText('cart.promptNotSent(0780313348, RWF 200)');
      donateCart.mockResolvedValueOnce(invoice(2, { promptSent: true }));

      typePhone('0780313349');
      fireEvent.click(await momoButton('200'));

      await screen.findByText('Approve on your phone');
      expect(resendCartPrompt).not.toHaveBeenCalled();
      expect(donateCart).toHaveBeenLastCalledWith(
        [expect.objectContaining({ donorPhone: '+250780313349' })],
        'momo',
      );
    });

    it.each([
      ['the old invoice has expired', { status: 'failed', promptSent: false }],
      // What the API client returns for a backend without the retry route.
      ['the backend cannot prompt again', null],
    ])('raises a new invoice when %s', async (_why, answer) => {
      resendCartPrompt.mockResolvedValueOnce(answer);
      await waitingForPhone();
      await screen.findByText('Approve on your phone');
      donateCart.mockResolvedValueOnce(invoice(2, { promptSent: true }));

      resend();

      await waitFor(() => expect(donateCart).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(checkStatus).toHaveBeenCalledWith('donation-2'));
    });
  });

  // A prompt can only settle an RWF invoice.
  it('sends a basket in another currency to the sheet, with no prompt on offer', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    setup([{ ...SCHOLARSHIP, amount: 25 }], 'USD');

    fireEvent.click(await screen.findByRole('button', { name: 'cart.pay($25)' }));

    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));
    expect(donateCart).toHaveBeenCalledWith([expect.objectContaining({ amount: 25 })], 'card');
    expect(screen.queryByRole('button', { name: /^cart\.payMomo/ })).not.toBeInTheDocument();
    // The sheet is the only way, so there is nothing to choose between.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});

describe('CartDrawer checkout through the payment sheet', () => {
  it('reports what was paid: the amount, the items and the payment reference', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    const { onSuccess } = setup([SCHOLARSHIP]);

    await payInSheet();
    await widget.payerPays('880000000001');

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const summary = onSuccess.mock.calls[0][0];
    // The sheet path never recorded the total, so the thank-you page and the
    // receipt both announced a gift of "RWF 0".
    expect(summary.total).toBe(200);
    expect(summary.items).toEqual([SCHOLARSHIP]);
    expect(summary.reference).toBe('DON-1');
    expect(summary.invoiceNumber).toBe('880000000001');
    expect(summary.methodName).toBe('receipt.methodOnline');
    // No number is needed to pay this way, and none was asked for.
    expect(donateCart).toHaveBeenCalledWith(
      [expect.objectContaining({ paymentMethod: 'card' })],
      'card',
    );
  });

  it('lets the donor come back from the sheet to Mobile Money', async () => {
    donateCart.mockResolvedValueOnce(invoice(1));
    setup([SCHOLARSHIP]);

    await payInSheet();
    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));
    expect(screen.queryByRole('button', { name: /^cart\.pay/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'cart.backToMomo' }));

    // Back on the form, with the choice they just made showing.
    expect(await momoButton('200')).toBeEnabled();
    expect(await momoOption()).toBeChecked();
  });

  // The waiting screen has its own button for the sheet. A donor who uses it
  // and then changes their basket lands back on the form: it should show the
  // way to pay they last asked for, not the one they gave up on.
  it('remembers card as the choice after the sheet was opened from the waiting screen', async () => {
    donateCart.mockResolvedValueOnce(invoice(1, { promptSent: true }));
    const { setBasket } = setup([SCHOLARSHIP]);

    typePhone('0780313348');
    fireEvent.click(await momoButton('200'));
    await screen.findByText('Approve on your phone');
    fireEvent.click(await anotherWayButton());
    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));

    setBasket([{ ...SCHOLARSHIP, amount: 5000 }]);

    expect(await cardButton('5,000')).toBeEnabled();
    expect(await cardOption()).toBeChecked();
  });

  it('raises a new invoice for a second gift instead of reusing the paid one', async () => {
    donateCart.mockResolvedValueOnce(invoice(1)).mockResolvedValueOnce(invoice(2));
    const { onSuccess, setBasket } = setup([SCHOLARSHIP]);

    await payInSheet();
    await widget.payerPays('880000000001');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

    // The page empties the cart; the donor gives again without reloading.
    setBasket([]);
    setBasket([ORPHANS]);
    // A new gift starts from the default, not from the last gift's choice.
    expect(await momoOption()).toBeChecked();

    // The drawer stays mounted between gifts. Holding on to the first invoice
    // reopened it here, IremboPay answered "already paid", and the second gift
    // was announced as received with nothing charged.
    await payInSheet('500');
    await waitFor(() => expect(widget.opened).toEqual(['880000000001', '880000000002']));
    expect(donateCart).toHaveBeenCalledTimes(2);
    expect(onSuccess).toHaveBeenCalledTimes(1);

    await widget.payerPays('880000000002');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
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

    await payInSheet();
    await waitFor(() => expect(widget.opened).toEqual(['880000000001']));

    // Still unpaid, and now the donor wants to give more.
    setBasket([{ ...SCHOLARSHIP, amount: 5000 }]);

    // Card is still their choice; only the invoice is new.
    fireEvent.click(await cardButton('5,000'));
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

    await payInSheet();
    await widget.payerPays('880000000001');
    await screen.findByText(/Confirming your payment/);

    // The money has left the donor's account; the basket changes underneath.
    setBasket([{ ...SCHOLARSHIP, amount: 5000 }]);
    expect(screen.queryByRole('button', { name: /^cart\.pay/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cart.backToMomo' })).not.toBeInTheDocument();

    await act(async () => answer({ status: 'SUCCESSFUL' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(donateCart).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0]).toMatchObject({
      total: 200,
      reference: 'DON-1',
      items: [SCHOLARSHIP],
    });
  });
});
