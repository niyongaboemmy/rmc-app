import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder, Not, IsNull } from 'typeorm';
import { Donation, DonationStatus, DonationFrequency } from './entities/donation.entity';
import { DonationCampaign, CampaignStatus } from './entities/donation-campaign.entity';
import { CreateDonationDto } from './dto/create-donation.dto';
import { UpdateDonationDto } from './dto/update-donation.dto';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { UpdateCampaignDto } from './dto/update-campaign.dto';
import { PaymentGatewayService } from '../payments/payment-gateway.service';
import { PaymentStatusResult } from '../payments/payment-gateway.port';
import { momoNetworkFor } from '../payments/momo-network';
import { realDonationSql } from '../payments/real-payments';
import { SmsService } from '../integrations/sms/sms.service';
import { DonationSmsTemplates } from './donation-sms-templates';
import { parseDonationMeta } from './donation-meta';
import { donationPaymentTypeKey } from './donation-payment-type';
import { isOnlineDonationMethod, normalizeDonationMethod } from './donation-payment-method';
import { toXlsxBuffer, formatDateTime } from '../common/utils/xlsx';
import { applyDateRange } from '../common/utils/date-range';

export interface DonationFilters {
  dateFrom?: string;
  dateTo?: string;
  campaignId?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
  sort?: string;
  order?: string;
  /** Structured metadata carried in `message` (see donationMeta on the frontend). */
  category?: string;
  niyyah?: string;
  /** Real column, unlike the two above. */
  method?: string;
}

/** Keys of the exported donation rows, in column order. */
const DONATION_EXPORT_COLUMNS = [
  'Transaction Ref',
  'Date',
  'Donor',
  'Donor Email',
  'Donor Phone',
  'Anonymous',
  'Fund',
  'Category',
  'Intention',
  'Amount',
  'Currency',
  'Method',
  'Status',
  'Frequency',
  'Payment Reference',
];

/**
 * Match one `key:value` segment of the pipe-delimited metadata packed into a
 * donation's `message` ("niyyah:sadaqah|category:charity").
 *
 * A plain LIKE '%category:charity%' would also match "category:charity2", so this
 * anchors on the segment boundary. Values are restricted to the same charset the
 * writer uses; anything else can't be a real key and is made to match nothing
 * rather than being interpolated into a regex.
 */
function metaSegmentRegex(key: 'category' | 'niyyah', value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return '(?!)';
  return `(^|\\|)${key}:${value}(\\||$)`;
}

/** The short reference the admin UI shows for a donation — keep the two in step. */
export function txnRef(id: string): string {
  return `TXN-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/**
 * What anyone holding a receipt number may be told about it.
 *
 * Deliberately nothing about the donor: the number is printed on a document
 * that gets forwarded, photographed and filed, and the QR code on it opens a
 * page with no login in front of it.
 */
export interface ReceiptVerification {
  reference: string;
  total: number;
  currency: string;
  /** How many gifts the one payment covered. */
  gifts: number;
  paidAt: Date;
}

/** Whitelist of sortable columns for the admin donations list. */
const DONATION_SORT_COLUMNS: Record<string, string> = {
  date: 'donation.donatedAt',
  amount: 'donation.amount',
  donor: 'donation.donorName',
  status: 'donation.status',
};

@Injectable()
export class DonationsService {
  private readonly logger = new Logger(DonationsService.name);

  constructor(
    @InjectRepository(Donation)
    private readonly donations: Repository<Donation>,
    @InjectRepository(DonationCampaign)
    private readonly campaigns: Repository<DonationCampaign>,
    private readonly paymentGateway: PaymentGatewayService,
    private readonly smsService: SmsService,
    private readonly configService: ConfigService,
  ) {}

  // ── Public ───────────────────────────────────────────────────────────────

  /**
   * Active programs shown on the public donate page, each enriched with its
   * live raised total (sum of completed donation transactions in the program's
   * currency) — the same figure the admin Programs tab shows.
   */
  async listPublicCampaigns() {
    const campaigns = await this.campaigns.find({
      where: { status: CampaignStatus.ACTIVE },
      order: { startDate: 'ASC' },
    });
    const { received } = await this.getReceivedMap();
    return campaigns.map((c) => ({
      id: c.id,
      slug: c.slug,
      title: c.title,
      description: c.description,
      targetAmount: Number(c.targetAmount),
      receivedAmount: received.get(`${c.id}|${c.currency}`) ?? 0,
      currency: c.currency,
      fundType: c.fundType,
      subFundId: c.subFundId,
      heroImageUrl: c.heroImageUrl,
      startDate: c.startDate,
      endDate: c.endDate,
    }));
  }

  /**
   * Marks donations FAILED when the gateway could not be reached at all, then
   * re-raises as a 503.
   *
   * The distinction this draws is between "the provider said no" and "the
   * provider said nothing". A declined payment already lands as FAILED further
   * down; this is the other case — the request timed out, or came back 5xx
   * three times, and `charge()` threw.
   *
   * Left alone, such a donation kept `status = pending` and a null
   * `paymentReference`, which is the worst of both worlds: the donor is shown a
   * receipt for a payment nobody was ever asked for, and the reconciliation
   * sweeper skips the row forever because it filters on `d.paymentReference`.
   * The row is then a permanent phantom — never re-checked, never cleaned up,
   * and counted in campaign totals as money on its way.
   *
   * No money can have moved: the throw means we never got an invoice back, so
   * there was nothing for the donor to approve on their handset. FAILED is
   * therefore the honest record, and it is re-triable — the donor simply
   * donates again, with a new transaction id.
   */
  /**
   * IremboPay pushes MoMo prompts for RWF invoices only. Refused before any
   * donation is written, so a USD "momo" gift is not left pending forever on a
   * prompt that will never arrive.
   */
  private assertMomoCurrency(currency: string | undefined, isMomo: boolean): void {
    const ccy = (currency ?? 'RWF').toUpperCase();
    if (isMomo && ccy !== 'RWF') {
      throw new BadRequestException(
        `Mobile Money is available for RWF donations only. Pay ${ccy} by card.`,
      );
    }
  }

  private async failUnreachable(donations: Donation[], error: unknown): Promise<never> {
    const reason = error instanceof Error ? error.message : String(error);
    const ids = donations.map((d) => d.id).join(', ');
    // A 400 from the gateway is our configuration refusing the charge — no
    // product or account for this currency — not an outage. Retrying would
    // not help, so the donor must not be told to.
    const refused = error instanceof BadRequestException;
    this.logger.error(
      `[Donations] Payment ${refused ? 'refused' : 'provider unreachable'} for donation(s) ${ids}: ${reason}`,
    );

    for (const donation of donations) {
      donation.status = DonationStatus.FAILED;
      // No `paymentReference` — there is no provider-side record to point at.
      // Both columns are narrow (varchar 20 / 255) and an over-long value throws
      // on save, which would put us right back to a stuck pending row.
      donation.gatewayResponseCode = refused ? 'REFUSED' : 'UNREACHABLE';
      donation.gatewayMessage = reason.slice(0, 255);
    }
    // Best-effort: if the database write also fails we still want the donor to
    // get the 503 rather than a 500 that says nothing about what went wrong.
    try {
      await this.donations.save(donations);
    } catch (saveError) {
      this.logger.error(
        `[Donations] Could not mark donation(s) ${ids} failed: ${
          saveError instanceof Error ? saveError.message : String(saveError)
        }`,
      );
    }

    if (refused) {
      throw new BadRequestException({
        code: 'PAYMENT_NOT_AVAILABLE',
        message:
          'This gift cannot be paid online in the chosen currency. No payment was taken — please choose another currency or contact RMC.',
      });
    }

    // 503, not the 500 this used to surface: the site is fine, the payment
    // provider is not, and the donor should be told to try again shortly
    // rather than left thinking they broke something.
    throw new ServiceUnavailableException({
      code: 'PAYMENT_PROVIDER_UNAVAILABLE',
      message:
        'The mobile money service is not responding right now. No payment was taken — please try again in a few minutes.',
    });
  }

  /**
   * Whether a donation may be recorded as received without anyone being charged.
   *
   * Deny-by-default, and double-guarded exactly as the marriage-fee bypass is:
   * NODE_ENV must not be 'production' AND an explicit opt-in flag must be set.
   * The flag is deliberately NOT in .env.example, so copying the template onto a
   * production box cannot enable it. Raw process.env is read on purpose —
   * ConfigService's 'app.nodeEnv' defaults to 'development' when unset, which
   * would make the first guard useless.
   */
  private get unpaidDonationsAllowed(): boolean {
    return (
      process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_PAYMENT_BYPASS === 'true'
    );
  }

  /**
   * Refuses to record a donation that nobody was actually charged.
   *
   * `POST /donations` and `POST /donations/cart` are both `@Public()`, and both
   * used to fall back to `status = completed` whenever the gateway could not be
   * used — treating "we cannot charge you" as "you have paid". That was
   * reachable three ways, none of them theoretical:
   *
   *   - the gateway is unconfigured or inactive, so `canCharge()` is false and
   *     EVERY donation, mobile money included, is booked as received;
   *   - a card checkout is sent with no phone number (the card flow allows an
   *     empty one), which fails the `!!phone` test — the donor is then told
   *     "card payment is unavailable" while the row says paid;
   *   - anyone at all posts `paymentMethod: "cash"` with any amount, because the
   *     route needs no authentication.
   *
   * All three inflate campaign totals with money nobody sent, and between them
   * they account for the 31 uncharged rows migration 068 had to sweep.
   *
   * RMC collects through IremboPay only, so there is no method that legitimately
   * settles without a gateway — see donation-payment-method.ts. An unrecognised
   * or absent one is refused here rather than assumed paid. The DTO rejects most
   * of them at the edge; this catches callers that skip the validation pipe.
   */
  private refuseUnpaid(reason: 'no-gateway' | 'no-phone' | 'unsupported-method'): void {
    if (this.unpaidDonationsAllowed) {
      this.logger.warn(
        `[Donations] Recording a donation as completed with no payment — dev bypass is ON (${reason}). This must never happen in production.`,
      );
      return;
    }

    if (reason === 'no-phone') {
      throw new BadRequestException({
        code: 'PHONE_REQUIRED',
        message: 'A mobile money number is needed to take this payment.',
      });
    }
    if (reason === 'unsupported-method') {
      throw new BadRequestException({
        code: 'UNSUPPORTED_PAYMENT_METHOD',
        message: 'Choose a payment method we can collect — mobile money or card.',
      });
    }
    // The gateway is unconfigured or switched off. Ours to fix, not the donor's.
    this.logger.error(
      '[Donations] Refusing a donation: no payment provider is configured or active.',
    );
    throw new ServiceUnavailableException({
      code: 'PAYMENT_PROVIDER_UNAVAILABLE',
      message:
        'Online donations are temporarily unavailable. No payment was taken — please try again shortly.',
    });
  }

  /**
   * Record a donation from the public donate page.
   *
   * When a real payment gateway drives the transaction (Mobile Money, with
   * credentials configured and a payer phone supplied) the donation starts as
   * "pending" and a collection request is initiated; its status is confirmed
   * later via {@link refreshPaymentStatus} (gateway polling). Without an active
   * gateway there is nothing to verify, so the donation is treated as received
   * immediately ("completed") — this also covers offline/manual methods, which
   * an admin can correct from the donations report if needed.
   */
  async create(dto: CreateDonationDto, donorId: string | null): Promise<Donation> {
    this.assertMomoCurrency(dto.currency, normalizeDonationMethod(dto.paymentMethod) === 'momo');

    let campaignId: string | null = null;
    if (dto.campaignSlug) {
      const campaign = await this.campaigns.findOne({ where: { slug: dto.campaignSlug } });
      campaignId = campaign?.id ?? null;
    }

    // Ask the gateway, not one named provider. Keying this on a single
    // provider's credentials meant that switching the active provider made
    // every donation fall through to "no gateway available, assume paid" —
    // recording money as received that nobody had been asked for.
    //
    // The method is classified rather than compared to a literal, for exactly
    // the same reason: `'MOMO'`, `'IREMBOPAY'` and `'card'` all missed a bare
    // `=== 'momo'` test and landed in the offline branch, which writes
    // `completed`. An online method must reach the gateway or fail loudly; it
    // must never be quietly booked as received.
    const paymentMethod = normalizeDonationMethod(dto.paymentMethod);
    const isOnline = isOnlineDonationMethod(paymentMethod);
    const chargeable = isOnline && (await this.paymentGateway.canCharge());

    // Two refusals, in the order their causes differ. The classifier above says
    // which methods a gateway collects; these say that nothing else may be
    // recorded on this route at all — see refuseUnpaid.
    if (!isOnline) this.refuseUnpaid('unsupported-method');
    else if (!chargeable) this.refuseUnpaid('no-gateway');

    // False only under the dev bypass, the one case where refuseUnpaid returns
    // rather than throwing.
    const useGateway = chargeable;

    const donation = this.donations.create({
      campaignId,
      donorId,
      donorName: dto.isAnonymous ? null : (dto.donorName ?? null),
      donorEmail: dto.donorEmail ?? null,
      donorPhone: dto.donorPhone ?? null,
      isAnonymous: dto.isAnonymous ?? false,
      amount: dto.amount,
      currency: dto.currency ?? 'RWF',
      frequency: dto.frequency ?? DonationFrequency.ONCE,
      paymentMethod,
      // COMPLETED is reachable only under the dev bypass now; refuseUnpaid
      // has already thrown otherwise.
      status: useGateway ? DonationStatus.PENDING : DonationStatus.COMPLETED,
      message: dto.message ?? null,
      donatedAt: new Date(),
    });
    const saved = await this.donations.save(donation);

    if (useGateway) {
      const requestTxnId = `DON-${saved.id.slice(0, 8)}-${Date.now()}`;
      // callback URL is resolved by the gateway from the provider's settings

      // Routed through the gateway port rather than a hardwired provider, so
      // switching to IremboPay is a settings change rather than a deploy. The
      // `DON-` prefix is preserved either way — the webhook services match on it.
      // A throw here means the provider never answered — see failUnreachable.
      const result = await this.paymentGateway
        .charge({
          transactionId: requestTxnId,
          amount: Number(saved.amount),
          currency: saved.currency,
          paymentTypeKey: donationPaymentTypeKey(parseDonationMeta(saved.message)),
          referenceId: saved.id,
          payer: {
            name: saved.donorName ?? undefined,
            phone: dto.donorPhone ?? undefined,
            email: saved.donorEmail ?? undefined,
          },
          description: 'RMC Donation – Rwanda Muslim Council',
          // A card donor settles on the hosted widget; only a MoMo donor gets a
          // prompt, and only when they actually supplied a number to push to.
          pushProvider: paymentMethod === 'momo' && dto.donorPhone ? 'MTN' : undefined,
        })
        .catch((error) => this.failUnreachable([saved], error));

      // `domainReference` is the value the provider's callback carries back —
      // our own transaction id — which is what the webhook services match on.
      saved.paymentReference = result.domainReference || requestTxnId;
      saved.gatewayResponseCode = result.responseCode || null;
      saved.gatewayMessage = result.message || null;

      if (result.status === 'SUCCESSFUL') {
        saved.status = DonationStatus.COMPLETED;
      } else if (result.status === 'FAILED') {
        saved.status = DonationStatus.FAILED;
        this.logger.warn(
          `[Donations] Payment failed for donation ${saved.id}: rc=${result.responseCode} message="${result.message}"`,
        );
      }
      await this.donations.save(saved);
    }

    return saved;
  }

  /**
   * Records a whole cart as one payment.
   *
   * The cart is several donations — one per campaign the donor chose — but the
   * donor should be asked for money once. So every donation in the basket
   * shares a single `paymentReference`, and the gateway is given one charge
   * carrying a line per donation. On IremboPay that becomes a single invoice
   * with several payment items, which is what makes card and bank payment
   * possible for a multi-item cart: a hosted widget settles one invoice, not
   * three.
   *
   * The webhook settles every donation sharing the reference — see
   * `DonationWebhookService`.
   */
  async createCart(
    dtos: CreateDonationDto[],
    donorId: string | null,
    channel: 'momo' | 'card' = 'momo',
  ): Promise<{
    donations: Donation[];
    transactionId: string;
    invoiceNumber: string | null;
    paymentLinkUrl: string | null;
    publicKey: string | null;
    widgetScriptUrl: string | null;
    /**
     * True only when a MoMo prompt really went to the donor's phone. When a
     * prompt was asked for and this is false, the page must not show "approve
     * on your phone" — the invoice is unpaid and nothing is coming.
     */
    promptSent: boolean;
    message: string;
  }> {
    if (dtos.length === 0) throw new BadRequestException('The cart is empty');

    // One payment, one IremboPay account, and the account fixes the currency —
    // so a basket is in one currency. The donate page clears the cart on a
    // currency switch; this covers a client that does not.
    const currencies = new Set(dtos.map((d) => (d.currency ?? 'RWF').toUpperCase()));
    if (currencies.size > 1) {
      throw new BadRequestException(
        `A basket is paid in one currency, but this one mixes ${[...currencies].join(', ')}.`,
      );
    }
    this.assertMomoCurrency([...currencies][0], channel === 'momo');

    const phone = dtos.find((d) => d.donorPhone)?.donorPhone;

    // The basket is settled by one payment, so every item must name a method a
    // gateway can collect. The old test compared each to the literal `'momo'`,
    // which meant a card basket (whose items say `'card'`) skipped the gateway
    // and every donation in it was written `completed` without a payment.
    // Classify instead. One unrecognised item fails the basket rather than
    // quietly settling the rest.
    const methods = dtos.map((d) => normalizeDonationMethod(d.paymentMethod));
    const isOnline = methods.every((m) => isOnlineDonationMethod(m));
    // A MoMo prompt needs somewhere to go; a card basket settles on the hosted
    // widget and does not. Requiring a phone regardless was what made an
    // empty-phone card basket skip the gateway and be booked as paid.
    const phoneOk = channel !== 'momo' || !!phone;
    const chargeable = isOnline && phoneOk && (await this.paymentGateway.canCharge());

    // Same three refusals as create(), for the same reasons — see refuseUnpaid.
    if (!isOnline) this.refuseUnpaid('unsupported-method');
    else if (!phoneOk) this.refuseUnpaid('no-phone');
    else if (!chargeable) this.refuseUnpaid('no-gateway');

    // False only under the dev bypass, the one case where refuseUnpaid returns.
    const useGateway = chargeable;

    const saved: Donation[] = [];
    for (const dto of dtos) {
      let campaignId: string | null = null;
      if (dto.campaignSlug) {
        const campaign = await this.campaigns.findOne({ where: { slug: dto.campaignSlug } });
        campaignId = campaign?.id ?? null;
      }
      saved.push(
        await this.donations.save(
          this.donations.create({
            campaignId,
            donorId,
            donorName: dto.isAnonymous ? null : (dto.donorName ?? null),
            donorEmail: dto.donorEmail ?? null,
            donorPhone: dto.donorPhone ?? null,
            isAnonymous: dto.isAnonymous ?? false,
            amount: dto.amount,
            currency: dto.currency ?? 'RWF',
            frequency: dto.frequency ?? DonationFrequency.ONCE,
            paymentMethod: normalizeDonationMethod(dto.paymentMethod),
            // Dev bypass only — refuseUnpaid has already thrown otherwise.
            status: useGateway ? DonationStatus.PENDING : DonationStatus.COMPLETED,
            message: dto.message ?? null,
            donatedAt: new Date(),
          }),
        ),
      );
    }

    if (!useGateway) {
      return {
        donations: saved,
        transactionId: '',
        invoiceNumber: null,
        paymentLinkUrl: null,
        publicKey: null,
        widgetScriptUrl: null,
        promptSent: false,
        message: 'Recorded without an online payment (development bypass).',
      };
    }

    // One id for the basket. Keeps the `DON-` prefix the webhook matching needs.
    const requestTxnId = `DON-${saved[0].id.slice(0, 8)}-${Date.now()}`;
    const total = saved.reduce((sum, d) => sum + Number(d.amount), 0);

    // The whole basket fails together, since it is one charge — see failUnreachable.
    const result = await this.paymentGateway
      .charge({
        transactionId: requestTxnId,
        amount: total,
        currency: saved[0].currency,
        // Logging only: the invoice's products come from `items` below.
        paymentTypeKey: donationPaymentTypeKey(parseDonationMeta(saved[0].message)),
        referenceId: saved[0].id,
        payer: {
          name: saved[0].donorName ?? undefined,
          phone,
          email: saved[0].donorEmail ?? undefined,
        },
        description: 'RMC Donation – Rwanda Muslim Council',
        // Each line under its own product (Sadaqat, Zakatul maal, …) — one
        // invoice can carry several, since they share the account and currency.
        items: saved.map((d) => ({
          paymentTypeKey: donationPaymentTypeKey(parseDonationMeta(d.message)),
          amount: Number(d.amount),
          quantity: 1,
          description: d.message ?? undefined,
        })),
        // The prompt goes through the donor's own network, read from the
        // number. It was always 'MTN', which the gateway rejects for an Airtel
        // subscriber. An unrecognised number keeps the old value: the provider
        // refuses to push to it and leaves the invoice payable another way.
        pushProvider: channel === 'momo' ? (momoNetworkFor(phone) ?? 'MTN') : undefined,
      })
      .catch((error) => this.failUnreachable(saved, error));

    // Every donation in the basket points at the same payment.
    for (const donation of saved) {
      donation.paymentReference = result.domainReference || requestTxnId;
      donation.gatewayResponseCode = result.responseCode || null;
      donation.gatewayMessage = result.message || null;
      if (result.status === 'SUCCESSFUL') donation.status = DonationStatus.COMPLETED;
      else if (result.status === 'FAILED') donation.status = DonationStatus.FAILED;
    }
    await this.donations.save(saved);

    return {
      donations: saved,
      transactionId: requestTxnId,
      invoiceNumber: result.provider === 'irembopay' ? result.providerReference : null,
      paymentLinkUrl: result.paymentLinkUrl ?? null,
      publicKey: result.publicKey ?? null,
      widgetScriptUrl: result.widgetScriptUrl ?? null,
      promptSent: result.pushSent === true,
      message: result.message ?? '',
    };
  }

  /**
   * Sends the Mobile Money prompt again for a basket that has not been paid.
   *
   * The prompt goes to the number the basket was recorded with and to no other:
   * this route is public, and a caller who could name the phone could aim
   * payment prompts at anyone.
   *
   * It re-prompts the same payment rather than raising a new one. A donor who
   * asked again because the first prompt was slow would otherwise have two
   * prompts for the same gift, and approving both charges them twice.
   */
  async resendCartPrompt(
    transactionId: string,
  ): Promise<{ status: DonationStatus; promptSent: boolean }> {
    const basket = await this.donations.find({ where: { paymentReference: transactionId } });
    if (basket.length === 0) throw new NotFoundException('Payment not found');

    // Already settled one way or the other — by the first prompt, most likely.
    const open = basket.filter((d) => d.status === DonationStatus.PENDING);
    if (open.length === 0) return { status: basket[0].status, promptSent: false };

    const phone = basket.find((d) => d.donorPhone)?.donorPhone;
    const network = momoNetworkFor(phone);
    // No number a prompt can reach. The invoice is still payable another way.
    if (!phone || !network) return { status: DonationStatus.PENDING, promptSent: false };

    const result = await this.paymentGateway
      .resendPush(transactionId, phone, network)
      .catch((error) => {
        this.logger.warn(
          `[Donations] Could not resend the prompt for ${transactionId}: ${(error as Error).message}`,
        );
        return null;
      });
    // The gateway did not answer. Nothing was sent, and nothing is known to
    // have changed, so the basket stays as it was.
    if (!result) return { status: DonationStatus.PENDING, promptSent: false };

    if (result.status === 'PENDING') {
      return { status: DonationStatus.PENDING, promptSent: result.sent };
    }

    // The payment resolved while the donor was waiting. Only reported here:
    // settling a donation has side effects (the confirmation SMS), and those
    // belong to the one path that already does it — the status check the page
    // makes next, or the webhook.
    return {
      status: result.status === 'SUCCESSFUL' ? DonationStatus.COMPLETED : DonationStatus.FAILED,
      promptSent: false,
    };
  }

  /**
   * Confirms that a donation receipt is genuine — what the QR code on the
   * receipt leads to.
   *
   * A receipt is only ever issued for a confirmed payment, so that is the only
   * thing this confirms. A basket that is unpaid, failed or refunded answers
   * exactly like a number that was never issued: the route is public, and
   * "that number exists but was not paid" is not for a stranger to learn.
   */
  async verifyReceipt(reference: string): Promise<ReceiptVerification> {
    const ref = (reference ?? '').trim();
    // Longer than the column: it cannot match, so it is not worth a query.
    const basket =
      ref && ref.length <= 100
        ? await this.donations.find({ where: { paymentReference: ref } })
        : [];
    if (basket.length === 0 || basket.some((d) => d.status !== DonationStatus.COMPLETED)) {
      throw new NotFoundException('Receipt not found');
    }

    return {
      reference: ref,
      // `decimal` columns come back from Postgres as strings.
      total: basket.reduce((sum, d) => sum + Number(d.amount), 0),
      currency: basket[0].currency,
      gifts: basket.length,
      paidAt: basket.reduce(
        (first, d) => (d.donatedAt < first ? d.donatedAt : first),
        basket[0].donatedAt,
      ),
    };
  }

  /**
   * Re-check a pending gateway-backed donation against the payment provider and
   * advance its status (pending → completed/failed). Safe to call repeatedly;
   * it only contacts the gateway while the donation is still pending and has a
   * payment reference. Returns the (possibly updated) donation.
   */
  async refreshPaymentStatus(id: string): Promise<Donation> {
    const donation = await this.donations.findOne({
      where: { id },
      relations: ['campaign'],
    });
    if (!donation) throw new NotFoundException('Donation not found');

    if (donation.status === DonationStatus.PENDING && donation.paymentReference) {
      // `paymentReference` is our own transaction id, which is what the gateway
      // port resolves against. Historical rows written by the retired provider
      // stored it as "requestTxnId|gatewayTxnId"; take the leading half so those
      // still resolve rather than 404-ing at the provider.
      const reference = donation.paymentReference.split('|')[0];

      let result: PaymentStatusResult;
      try {
        result = await this.paymentGateway.getStatus(reference);
      } catch (err) {
        // No gateway active/configured, or the provider is unreachable. A
        // refresh is a read — it must never fail the caller's request, and the
        // reconciliation cron will pick the donation up regardless.
        this.logger.warn(
          `[Donations] Status refresh failed for donation ${donation.id}: ${(err as Error).message}`,
        );
        return donation;
      }

      donation.gatewayResponseCode = result.responseCode || null;
      donation.gatewayMessage = result.message || null;

      if (result.status === 'SUCCESSFUL') {
        donation.status = DonationStatus.COMPLETED;
      } else if (result.status === 'FAILED') {
        donation.status = DonationStatus.FAILED;
        this.logger.warn(
          `[Donations] Payment failed for donation ${donation.id}: rc=${result.responseCode} message="${result.message}"`,
        );
      }

      if (result.status !== 'PENDING') {
        await this.donations.save(donation);
        if (donation.status === DonationStatus.COMPLETED && donation.donorPhone) {
          const amountStr = Number(donation.amount).toLocaleString('en-US');
          const msg = DonationSmsTemplates.paymentConfirmed(
            amountStr,
            donation.currency,
            donation.donorName,
          );
          void this.smsService.sendSms(donation.donorPhone, msg);
        }
      }
    }

    return donation;
  }

  // ── Admin: donations report ──────────────────────────────────────────────

  private applyFilters(
    qb: SelectQueryBuilder<Donation>,
    filters: DonationFilters,
  ): SelectQueryBuilder<Donation> {
    // Every admin list, total and export is about money RMC was really paid:
    // sandbox and other test payments are left out (see real-payments.ts).
    qb.andWhere(realDonationSql(qb.alias));
    applyDateRange(qb, 'donation.donatedAt', filters);
    if (filters.campaignId) {
      if (filters.campaignId === 'general') {
        qb.andWhere('donation.campaignId IS NULL');
      } else {
        qb.andWhere('donation.campaignId = :campaignId', { campaignId: filters.campaignId });
      }
    }
    if (filters.status) {
      qb.andWhere('donation.status = :status', { status: filters.status });
    }
    if (filters.search) {
      // Match donor name/email, or the raw transaction id (with a leading
      // "TXN-" reference prefix stripped so a pasted reference still matches).
      const raw = filters.search.trim().replace(/^txn-/i, '');
      qb.andWhere(
        '(donation.donorName ILIKE :s OR donation.donorEmail ILIKE :s OR donation.id::text ILIKE :ids)',
        { s: `%${filters.search}%`, ids: `%${raw}%` },
      );
    }
    // Category and intention are not columns — they live in the `message` metadata.
    if (filters.category) {
      qb.andWhere('donation.message ~ :catRe', {
        catRe: metaSegmentRegex('category', filters.category),
      });
    }
    if (filters.niyyah) {
      qb.andWhere('donation.message ~ :niyRe', {
        niyRe: metaSegmentRegex('niyyah', filters.niyyah),
      });
    }
    if (filters.method) {
      qb.andWhere('donation.paymentMethod = :method', { method: filters.method });
    }
    return qb;
  }

  /**
   * Every donation matching the filters as an .xlsx report.
   *
   * Reuses applyFilters, so the export inherits the list's exact semantics — the
   * inclusive end date, the "general" campaign sentinel, the TXN- prefix strip — and
   * deliberately ignores page/limit: the point of a report is the whole filtered set,
   * not the 20 rows that happen to be on screen.
   */
  async adminExportXlsx(filters: DonationFilters): Promise<Buffer> {
    const qb = this.donations
      .createQueryBuilder('donation')
      .leftJoinAndSelect('donation.campaign', 'campaign')
      .orderBy('donation.donatedAt', 'DESC')
      .addOrderBy('donation.id', 'DESC');

    this.applyFilters(qb, filters);
    const donations = await qb.getMany();

    const rows = donations.map((d) => {
      const meta = parseDonationMeta(d.message);
      return {
        'Transaction Ref': txnRef(d.id),
        Date: formatDateTime(d.donatedAt),
        // An anonymous donor's identity is hidden in the UI; a spreadsheet that
        // names them anyway would leak exactly what the flag exists to protect.
        Donor: d.isAnonymous ? 'Anonymous' : d.donorName?.trim() || 'Unknown',
        'Donor Email': d.isAnonymous ? '' : (d.donorEmail ?? ''),
        'Donor Phone': d.isAnonymous ? '' : (d.donorPhone ?? ''),
        Anonymous: d.isAnonymous ? 'Yes' : 'No',
        Fund: d.campaign?.title ?? 'General Fund',
        // Stable metadata keys, not localized labels — the file has no locale.
        Category: meta.category ?? '',
        Intention: meta.niyyah ?? '',
        Amount: Number(d.amount),
        Currency: d.currency,
        Method: d.paymentMethod ?? '',
        Status: d.status,
        Frequency: d.frequency,
        'Payment Reference': d.paymentReference ?? '',
      };
    });

    return toXlsxBuffer('Donations', DONATION_EXPORT_COLUMNS, rows);
  }

  async adminFindAll(filters: DonationFilters) {
    const page = filters.page && filters.page > 0 ? filters.page : 1;
    const limit = filters.limit && filters.limit > 0 ? filters.limit : 20;

    const sortCol = DONATION_SORT_COLUMNS[filters.sort ?? 'date'] ?? DONATION_SORT_COLUMNS.date;
    const order = (filters.order ?? '').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const qb = this.donations
      .createQueryBuilder('donation')
      .leftJoinAndSelect('donation.campaign', 'campaign')
      .orderBy(sortCol, order)
      // Stable secondary ordering so paging is deterministic on ties.
      .addOrderBy('donation.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    this.applyFilters(qb, filters);

    const [items, total] = await qb.getManyAndCount();

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /**
   * Daily completed-donation totals for the dashboard chart — a continuous,
   * zero-filled series of the last `days` days in the given currency.
   */
  async adminGetDailyReceived(days = 30, currency = 'RWF') {
    const span = Math.min(Math.max(Math.trunc(days) || 30, 1), 365);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (span - 1));
    const startKey = start.toISOString().slice(0, 10);

    // NOTE: these three expressions carry a `::date` cast, and TypeORM only
    // rewrites `alias.property` when it is followed by a space, `=`, `)` or `,`.
    // The trailing `:` defeats that, so the property name would reach Postgres
    // raw and fail as the lower-cased `donation.donatedat`. Spell the real
    // column out instead — `donatedAt` is the only field here whose column name
    // differs from its property.
    const rows = await this.donations
      .createQueryBuilder('donation')
      .select(`TO_CHAR("donation"."donated_at"::date, 'YYYY-MM-DD')`, 'date')
      .addSelect(
        `COALESCE(SUM(donation.amount) FILTER (WHERE donation.status = 'completed'), 0)`,
        'received',
      )
      .addSelect(`COUNT(*) FILTER (WHERE donation.status = 'completed')`, 'count')
      .where('donation.currency = :currency', { currency })
      .andWhere(realDonationSql('donation'))
      .andWhere(`"donation"."donated_at"::date >= :start`, { start: startKey })
      .groupBy(`"donation"."donated_at"::date`)
      .getRawMany<{ date: string; received: string; count: string }>();

    const byDate = new Map(rows.map((r) => [r.date, r]));
    const series: { date: string; received: number; count: number }[] = [];
    for (let i = 0; i < span; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      const r = byDate.get(key);
      series.push({
        date: key,
        received: r ? Number(r.received) : 0,
        count: r ? Number(r.count) : 0,
      });
    }
    return { currency, days: span, series };
  }

  /** Top-line stats + per-program / per-currency / per-status breakdowns. */
  async adminGetStats(filters: DonationFilters) {
    // Per currency: received (completed) vs pending vs all
    const byCurrencyQb = this.donations
      .createQueryBuilder('donation')
      .select('donation.currency', 'currency')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        `COALESCE(SUM(donation.amount) FILTER (WHERE donation.status = 'completed'), 0)`,
        'received',
      )
      .addSelect(
        `COALESCE(SUM(donation.amount) FILTER (WHERE donation.status = 'pending'), 0)`,
        'pending',
      )
      .addSelect('COALESCE(SUM(donation.amount), 0)', 'total')
      .groupBy('donation.currency');
    this.applyFilters(byCurrencyQb, filters);
    const byCurrencyRaw = await byCurrencyQb.getRawMany();

    // Per program (campaign)
    const byProgramQb = this.donations
      .createQueryBuilder('donation')
      .leftJoin('donation.campaign', 'campaign')
      .select('donation.campaignId', 'campaignId')
      .addSelect('campaign.title', 'title')
      .addSelect('donation.currency', 'currency')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        `COALESCE(SUM(donation.amount) FILTER (WHERE donation.status = 'completed'), 0)`,
        'received',
      )
      .addSelect('COALESCE(SUM(donation.amount), 0)', 'total')
      .groupBy('donation.campaignId')
      .addGroupBy('campaign.title')
      .addGroupBy('donation.currency')
      .orderBy('received', 'DESC');
    this.applyFilters(byProgramQb, filters);
    const byProgramRaw = await byProgramQb.getRawMany();

    // Per status
    const byStatusQb = this.donations
      .createQueryBuilder('donation')
      .select('donation.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(donation.amount), 0)', 'total')
      .groupBy('donation.status');
    this.applyFilters(byStatusQb, filters);
    const byStatusRaw = await byStatusQb.getRawMany();

    const count = byCurrencyRaw.reduce((acc, r) => acc + Number(r.count), 0);

    return {
      count,
      byCurrency: byCurrencyRaw.map((r) => ({
        currency: r.currency,
        count: Number(r.count),
        received: Number(r.received),
        pending: Number(r.pending),
        total: Number(r.total),
      })),
      byProgram: byProgramRaw.map((r) => ({
        campaignId: r.campaignId,
        title: r.title ?? 'General fund',
        currency: r.currency,
        count: Number(r.count),
        received: Number(r.received),
        total: Number(r.total),
      })),
      byStatus: byStatusRaw.map((r) => ({
        status: r.status,
        count: Number(r.count),
        total: Number(r.total),
      })),
    };
  }

  async adminUpdateDonation(id: string, dto: UpdateDonationDto): Promise<Donation> {
    const donation = await this.donations.findOne({ where: { id } });
    if (!donation) throw new NotFoundException('Donation not found');

    if (dto.amount !== undefined) donation.amount = dto.amount;
    if (dto.status !== undefined) donation.status = dto.status;
    if (dto.frequency !== undefined) donation.frequency = dto.frequency;
    if (dto.campaignId !== undefined) donation.campaignId = dto.campaignId || null;
    if (dto.donorName !== undefined) donation.donorName = dto.donorName;
    if (dto.donorEmail !== undefined) donation.donorEmail = dto.donorEmail;
    if (dto.currency !== undefined) donation.currency = dto.currency;

    const saved = await this.donations.save(donation);

    // Note: a program's `raisedAmount` is the public-facing figure (shown
    // identically on the admin Programs tab and the client donate page) and is
    // managed explicitly via the program editor — we don't overwrite it here.

    return this.donations.findOne({
      where: { id: saved.id },
      relations: ['campaign'],
    }) as Promise<Donation>;
  }

  // ── Admin: program / campaign management ──────────────────────────────────

  /**
   * Per-campaign aggregates from completed donation transactions, grouped by
   * campaign AND currency so a campaign's received total is summed in its own
   * currency only (we never add e.g. USD gifts into an RWF total).
   */
  private async getReceivedMap(): Promise<{
    counts: Map<string, number>;
    received: Map<string, number>;
  }> {
    const agg = await this.donations
      .createQueryBuilder('donation')
      .select('donation.campaignId', 'campaignId')
      .addSelect('donation.currency', 'currency')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        `COALESCE(SUM(donation.amount) FILTER (WHERE donation.status = 'completed'), 0)`,
        'received',
      )
      .where('donation.campaignId IS NOT NULL')
      // The public donate page shows this total too: test money is not "raised".
      .andWhere(realDonationSql('donation'))
      .groupBy('donation.campaignId')
      .addGroupBy('donation.currency')
      .getRawMany();

    const counts = new Map<string, number>();
    const received = new Map<string, number>();
    for (const r of agg) {
      counts.set(r.campaignId, (counts.get(r.campaignId) ?? 0) + Number(r.count));
      received.set(`${r.campaignId}|${r.currency}`, Number(r.received));
    }
    return { counts, received };
  }

  /** All campaigns with live received totals + donation counts. */
  async adminListCampaigns() {
    const campaigns = await this.campaigns.find({ order: { startDate: 'ASC' } });
    const { counts, received } = await this.getReceivedMap();

    return campaigns.map((c) => ({
      ...c,
      targetAmount: Number(c.targetAmount),
      raisedAmount: Number(c.raisedAmount),
      receivedAmount: received.get(`${c.id}|${c.currency}`) ?? 0,
      donationCount: counts.get(c.id) ?? 0,
    }));
  }

  /** Soft-deleted (archived) programs, most-recently-deleted first, for the restore view. */
  async adminListDeletedCampaigns() {
    const campaigns = await this.campaigns.find({
      withDeleted: true,
      where: { deletedAt: Not(IsNull()) },
      order: { deletedAt: 'DESC' },
    });
    const { counts, received } = await this.getReceivedMap();

    return campaigns.map((c) => ({
      ...c,
      targetAmount: Number(c.targetAmount),
      raisedAmount: Number(c.raisedAmount),
      receivedAmount: received.get(`${c.id}|${c.currency}`) ?? 0,
      donationCount: counts.get(c.id) ?? 0,
    }));
  }

  /** Restore a soft-deleted program. No-op if it isn't deleted. */
  async restoreCampaign(id: string): Promise<{ id: string }> {
    const campaign = await this.campaigns.findOne({ where: { id }, withDeleted: true });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.deletedAt) await this.campaigns.recover(campaign);
    return { id };
  }

  private slugify(title: string): string {
    return title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 180);
  }

  /**
   * Return `base`, or `base-2`, `base-3`, … until it's free (ignoring `excludeId`).
   * Checks soft-deleted rows too (`withDeleted`), since the slug unique index spans
   * them — otherwise recreating a deleted program's slug hits a DB unique violation.
   */
  private async uniqueSlug(base: string, excludeId?: string): Promise<string> {
    let slug = base;
    let n = 1;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const existing = await this.campaigns.findOne({ where: { slug }, withDeleted: true });
      if (!existing || existing.id === excludeId) return slug;
      n += 1;
      slug = `${base}-${n}`;
    }
  }

  async createCampaign(dto: CreateCampaignDto, userId: string): Promise<DonationCampaign> {
    // Admin may supply a slug; otherwise derive it from the title.
    const base = this.slugify(dto.slug || dto.title) || 'campaign';
    const slug = await this.uniqueSlug(base);

    const campaign = this.campaigns.create({
      title: dto.title,
      slug,
      description: dto.description,
      targetAmount: dto.targetAmount,
      currency: dto.currency ?? 'RWF',
      fundType: dto.fundType ?? 'general',
      subFundId: dto.subFundId ?? null,
      startDate: dto.startDate ?? new Date().toISOString().slice(0, 10),
      endDate: dto.endDate ?? null,
      heroImageUrl: dto.heroImageUrl ?? null,
      status: dto.status ?? CampaignStatus.ACTIVE,
      createdBy: userId,
    });
    return this.campaigns.save(campaign);
  }

  async updateCampaign(id: string, dto: UpdateCampaignDto): Promise<DonationCampaign> {
    const campaign = await this.campaigns.findOne({ where: { id } });
    if (!campaign) throw new NotFoundException('Campaign not found');

    // Honor an admin-supplied slug change, keeping it unique.
    if (dto.slug !== undefined) {
      const base = this.slugify(dto.slug) || campaign.slug;
      if (base !== campaign.slug) campaign.slug = await this.uniqueSlug(base, campaign.id);
    }

    Object.assign(campaign, {
      title: dto.title ?? campaign.title,
      description: dto.description ?? campaign.description,
      targetAmount: dto.targetAmount ?? campaign.targetAmount,
      raisedAmount: dto.raisedAmount ?? campaign.raisedAmount,
      currency: dto.currency ?? campaign.currency,
      fundType: dto.fundType ?? campaign.fundType,
      subFundId: dto.subFundId !== undefined ? dto.subFundId : campaign.subFundId,
      startDate: dto.startDate ?? campaign.startDate,
      endDate: dto.endDate !== undefined ? dto.endDate : campaign.endDate,
      heroImageUrl: dto.heroImageUrl !== undefined ? dto.heroImageUrl : campaign.heroImageUrl,
      status: dto.status ?? campaign.status,
    });
    return this.campaigns.save(campaign);
  }

  async deleteCampaign(id: string): Promise<{ id: string }> {
    const campaign = await this.campaigns.findOne({ where: { id } });
    if (!campaign) throw new NotFoundException('Campaign not found');
    await this.campaigns.softRemove(campaign);
    return { id };
  }
}
