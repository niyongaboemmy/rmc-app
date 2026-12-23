import { isAxiosError } from 'axios';
import { apiClient } from './api';
import { downloadXlsx } from './downloadXlsx';

// ── Types ──────────────────────────────────────────────────────────────────────

export type DonationStatus = 'pending' | 'completed' | 'failed' | 'refunded';
export type DonationFrequency = 'once' | 'monthly' | 'yearly';
export type CampaignStatus = 'active' | 'paused' | 'closed';

export interface DonationCampaign {
  id: string;
  title: string;
  slug: string;
  description: string;
  targetAmount: number;
  raisedAmount: number;
  currency: string;
  fundType: string;
  subFundId: string | null;
  startDate: string;
  endDate: string | null;
  heroImageUrl: string | null;
  status: CampaignStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignWithStats extends DonationCampaign {
  receivedAmount: number;
  donationCount: number;
}

/** Public donate-page program with its live raised total (completed transactions). */
export interface PublicCampaign {
  id: string;
  slug: string;
  title: string;
  description: string;
  targetAmount: number;
  receivedAmount: number;
  currency: string;
  fundType: string;
  subFundId: string | null;
  heroImageUrl: string | null;
  startDate: string;
  endDate: string | null;
}

export interface Donation {
  id: string;
  campaignId: string | null;
  campaign: DonationCampaign | null;
  donorId: string | null;
  donorName: string | null;
  donorEmail: string | null;
  isAnonymous: boolean;
  amount: number;
  currency: string;
  frequency: DonationFrequency;
  paymentMethod: string | null;
  paymentReference: string | null;
  status: DonationStatus;
  message: string | null;
  donatedAt: string;
  createdAt: string;
}

export interface DonationsResult {
  items: Donation[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface DonationStats {
  count: number;
  byCurrency: { currency: string; count: number; received: number; pending: number; total: number }[];
  byProgram: { campaignId: string | null; title: string; currency: string; count: number; received: number; total: number }[];
  byStatus: { status: DonationStatus; count: number; total: number }[];
}

export interface CreateDonationPayload {
  campaignSlug?: string | null;
  amount: number;
  currency?: string;
  frequency?: DonationFrequency;
  paymentMethod?: string;
  donorName?: string;
  donorEmail?: string;
  donorPhone?: string;
  isAnonymous?: boolean;
  message?: string;
}

export type DonationSort = 'date' | 'amount' | 'donor' | 'status';
export type SortOrder = 'ASC' | 'DESC';

export interface DonationFilters {
  dateFrom?: string;
  dateTo?: string;
  campaignId?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
  sort?: DonationSort;
  order?: SortOrder;
}

/**
 * What a donations report can be narrowed by: the server-side list filters, plus
 * the three refinements the table applies to the loaded page (`category` and
 * `niyyah` come from the donation's message metadata, `method` is a real column).
 */
export interface DonationExportFilters {
  dateFrom?: string;
  dateTo?: string;
  campaignId?: string;
  status?: string;
  search?: string;
  category?: string;
  niyyah?: string;
  method?: string;
}

/** Filters on the combined donations + marriage payment ledger. */
export interface PaymentLedgerFilters {
  source?: 'donation' | 'marriage' | '';
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}

/** One day in the dashboard daily-received series. */
export interface DailyPoint {
  date: string;
  received: number;
  count: number;
}
export interface DailyReceived {
  currency: string;
  days: number;
  series: DailyPoint[];
}

export interface CampaignPayload {
  title?: string;
  slug?: string;
  description?: string;
  targetAmount?: number;
  raisedAmount?: number;
  currency?: string;
  fundType?: string;
  subFundId?: string | null;
  startDate?: string;
  endDate?: string | null;
  heroImageUrl?: string | null;
  status?: CampaignStatus;
}

export interface UpdateDonationPayload {
  amount?: number;
  status?: DonationStatus;
  frequency?: DonationFrequency;
  campaignId?: string | null;
  donorName?: string;
  donorEmail?: string;
  currency?: string;
}

// ── Display helpers ─────────────────────────────────────────────────────────────

export const STATUS_COLORS: Record<DonationStatus, string> = {
  completed: 'bg-green-100 text-green-700',
  pending: 'bg-yellow-100 text-yellow-700',
  failed: 'bg-red-100 text-red-700',
  refunded: 'bg-gray-100 text-gray-600',
};

export const STATUS_LABELS: Record<DonationStatus, string> = {
  completed: 'Completed',
  pending: 'Pending',
  failed: 'Failed',
  refunded: 'Refunded',
};

const SYMBOLS: Record<string, string> = { RWF: 'RWF', USD: '$', EUR: '€', GBP: '£' };

export function formatCurrency(currency: string, amount: number): string {
  const n = Number(amount || 0).toLocaleString('en-US');
  return currency === 'RWF' ? `RWF ${n}` : `${SYMBOLS[currency] ?? currency} ${n}`;
}

// ── API ─────────────────────────────────────────────────────────────────────────

export interface DonationCartResult {
  donations: Donation[];
  /** Our idempotency key; poll `/payments/status/:transactionId` with it. */
  transactionId: string;
  /** Null on providers without a hosted widget. */
  invoiceNumber: string | null;
  paymentLinkUrl: string | null;
  publicKey: string | null;
  widgetScriptUrl: string | null;
  /**
   * Whether a Mobile Money prompt really went to the donor's phone. `false`
   * means the invoice is unpaid and nothing is on its way, so the page must not
   * ask them to approve it. Absent on a backend that predates the flag.
   */
  promptSent?: boolean;
  message: string;
}

/**
 * What the public check says about a receipt. Nothing about the donor: the page
 * it feeds is open to anyone who has the receipt in their hands.
 */
export interface ReceiptVerification {
  reference: string;
  total: number;
  currency: string;
  /** How many gifts the one payment covered. */
  gifts: number;
  paidAt: string;
}

export const donationsApi = {
  // Public
  listCampaigns: async (): Promise<PublicCampaign[]> => {
    const { data } = await apiClient.get('/donations/campaigns');
    return data.data ?? data;
  },

  donate: async (payload: CreateDonationPayload): Promise<Donation> => {
    const { data } = await apiClient.post('/donations', payload);
    return data.data ?? data;
  },

  /**
   * Records the whole basket as one payment.
   *
   * Preferred over calling {@link donate} per item: a single payment means one
   * MoMo prompt instead of several, and it is the only way to offer card or
   * bank — a hosted widget settles one invoice, not one per basket line.
   */
  donateCart: async (
    items: CreateDonationPayload[],
    channel: 'momo' | 'card' = 'momo',
  ): Promise<DonationCartResult> => {
    const { data } = await apiClient.post('/donations/cart', { items, channel });
    return data.data ?? data;
  },

  /**
   * Sends the Mobile Money prompt again for a basket that is still unpaid — on
   * the same payment, so a donor who asks twice cannot be charged twice.
   *
   * `status` says where the payment stands now: the first prompt may have been
   * approved in the meantime (`completed`), or its invoice may have expired
   * (`failed`).
   *
   * Null when the backend has no such payment, or predates this route. There is
   * nothing to prompt again then, and the caller starts a new payment instead.
   */
  resendCartPrompt: async (
    transactionId: string,
  ): Promise<{ status: DonationStatus; promptSent: boolean } | null> => {
    try {
      const { data } = await apiClient.post(
        `/donations/cart/${encodeURIComponent(transactionId)}/prompt`,
      );
      return data.data ?? data;
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 404) return null;
      throw err;
    }
  },

  /**
   * Looks a receipt number up — the page behind the QR code on a receipt.
   *
   * Null means the backend knows no paid donation under that number. Any other
   * failure is thrown: "we could not check" must never be shown as "this
   * receipt is not genuine".
   */
  verifyReceipt: async (reference: string): Promise<ReceiptVerification | null> => {
    try {
      const { data } = await apiClient.get(
        `/donations/receipts/${encodeURIComponent(reference)}`,
      );
      return data.data ?? data;
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 404) return null;
      throw err;
    }
  },

  /** Re-check a pending (gateway-backed) donation and get its current status. */
  checkStatus: async (id: string): Promise<Donation> => {
    const { data } = await apiClient.get(`/donations/${id}/status`);
    return data.data ?? data;
  },

  // Admin
  admin: {
    list: async (filters?: DonationFilters): Promise<DonationsResult> => {
      const { data } = await apiClient.get('/admin/donations', { params: filters });
      return data.data ?? data;
    },

    getStats: async (filters?: Omit<DonationFilters, 'page' | 'limit' | 'search'>): Promise<DonationStats> => {
      const { data } = await apiClient.get('/admin/donations/stats', { params: filters });
      return data.data ?? data;
    },

    /**
     * Download every donation matching the filters as an .xlsx report — the whole
     * filtered set, not the page currently loaded. `category`, `niyyah` and `method`
     * are the meta refinements the table applies client-side; the backend honours
     * them too, so the file matches what is on screen.
     */
    exportXlsx: (filters: DonationExportFilters = {}): Promise<void> =>
      downloadXlsx('/admin/donations/export', { ...filters }, 'donations'),

    /**
     * Download the Payment History ledger (donations + marriage payments) as an
     * .xlsx report. Marriage rows are included by the backend only if the caller
     * may see them.
     */
    exportPaymentsXlsx: (filters: PaymentLedgerFilters = {}): Promise<void> =>
      downloadXlsx('/admin/finance/payments/export', { ...filters }, 'payment-history'),

    getDaily: async (days = 30, currency = 'RWF'): Promise<DailyReceived> => {
      const { data } = await apiClient.get('/admin/donations/daily', { params: { days, currency } });
      return data.data ?? data;
    },

    updateDonation: async (id: string, payload: UpdateDonationPayload): Promise<Donation> => {
      const { data } = await apiClient.patch(`/admin/donations/${id}`, payload);
      return data.data ?? data;
    },

    listCampaigns: async (): Promise<CampaignWithStats[]> => {
      const { data } = await apiClient.get('/admin/donations/campaigns');
      return data.data ?? data;
    },

    listDeletedCampaigns: async (): Promise<CampaignWithStats[]> => {
      const { data } = await apiClient.get('/admin/donations/campaigns/deleted');
      return data.data ?? data;
    },

    restoreCampaign: async (id: string): Promise<void> => {
      await apiClient.post(`/admin/donations/campaigns/${id}/restore`);
    },

    createCampaign: async (payload: CampaignPayload): Promise<DonationCampaign> => {
      const { data } = await apiClient.post('/admin/donations/campaigns', payload);
      return data.data ?? data;
    },

    updateCampaign: async (id: string, payload: CampaignPayload): Promise<DonationCampaign> => {
      const { data } = await apiClient.patch(`/admin/donations/campaigns/${id}`, payload);
      return data.data ?? data;
    },

    deleteCampaign: async (id: string): Promise<void> => {
      await apiClient.delete(`/admin/donations/campaigns/${id}`);
    },
  },
};
