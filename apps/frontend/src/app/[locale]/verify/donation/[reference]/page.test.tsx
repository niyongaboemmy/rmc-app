import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import DonationReceiptVerifyPage from './page';

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, vars?: { number?: string }) =>
    vars?.number !== undefined ? `${key}(${vars.number})` : key,
}));

let reference: string;
jest.mock('next/navigation', () => ({ useParams: () => ({ locale: 'en', reference }) }));

const verifyReceipt = jest.fn();
jest.mock('@/lib/donationsApi', () => ({
  donationsApi: { verifyReceipt: (...args: unknown[]) => verifyReceipt(...args) },
}));

const RECEIPT = {
  reference: 'DON-9cf4a5a2-1797967792728',
  total: 121,
  currency: 'RWF',
  gifts: 1,
  paidAt: '2026-12-22T12:00:00.000Z',
};

describe('DonationReceiptVerifyPage', () => {
  beforeEach(() => {
    reference = RECEIPT.reference;
    verifyReceipt.mockReset();
  });

  it('shows what was paid, for comparing with the receipt', async () => {
    verifyReceipt.mockResolvedValue(RECEIPT);
    render(<DonationReceiptVerifyPage />);

    expect(await screen.findByText('validTitle')).toBeInTheDocument();
    expect(screen.getByText('DON-9cf4a5a2-1797967792728')).toBeInTheDocument();
    expect(screen.getByText('RWF 121')).toBeInTheDocument();
    // In the style the receipt prints its own date in.
    expect(screen.getByText('22 December 2026')).toBeInTheDocument();
    expect(screen.getByText('paid')).toBeInTheDocument();
    expect(verifyReceipt).toHaveBeenCalledWith('DON-9cf4a5a2-1797967792728');
  });

  it('mentions the number of gifts only when one payment covered several', async () => {
    verifyReceipt.mockResolvedValue(RECEIPT);
    const { unmount } = render(<DonationReceiptVerifyPage />);
    await screen.findByText('validTitle');
    expect(screen.queryByText('gifts')).not.toBeInTheDocument();
    unmount();

    verifyReceipt.mockResolvedValue({ ...RECEIPT, gifts: 3, total: 7500 });
    render(<DonationReceiptVerifyPage />);
    expect(await screen.findByText('gifts')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('RWF 7,500')).toBeInTheDocument();
  });

  it('says so when no paid donation carries that number', async () => {
    verifyReceipt.mockResolvedValue(null);
    render(<DonationReceiptVerifyPage />);

    expect(await screen.findByText('notFoundTitle')).toBeInTheDocument();
    expect(screen.getByText('notFoundText(DON-9cf4a5a2-1797967792728)')).toBeInTheDocument();
    expect(screen.queryByText('validTitle')).not.toBeInTheDocument();
  });

  it('does not call a receipt fake because the check itself failed, and lets the reader retry', async () => {
    verifyReceipt.mockRejectedValueOnce(new Error('Network Error'));
    render(<DonationReceiptVerifyPage />);

    expect(await screen.findByText('errorTitle')).toBeInTheDocument();
    expect(screen.queryByText('notFoundTitle')).not.toBeInTheDocument();

    verifyReceipt.mockResolvedValue(RECEIPT);
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));

    expect(await screen.findByText('validTitle')).toBeInTheDocument();
    await waitFor(() => expect(verifyReceipt).toHaveBeenCalledTimes(2));
  });

  it('looks up the number as it was printed, not as the address encodes it', async () => {
    reference = 'DON%2D9cf4a5a2%2D1797967792728';
    verifyReceipt.mockResolvedValue(null);
    render(<DonationReceiptVerifyPage />);

    await screen.findByText('notFoundTitle');
    expect(verifyReceipt).toHaveBeenCalledWith('DON-9cf4a5a2-1797967792728');
  });
});
