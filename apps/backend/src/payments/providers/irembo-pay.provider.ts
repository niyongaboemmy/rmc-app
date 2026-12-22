import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PaymentMethodCode } from '../../payment-settings/entities/payment-method.entity';
import { ProviderProductsService } from '../../payment-settings/provider-products.service';
import { IremboPayConfigService } from '../../integrations/irembo-pay/irembo-pay.config.service';
import { IremboPayService } from '../../integrations/irembo-pay/irembo-pay.service';
import {
  IremboPayInvoiceService,
  toGatewayStatus,
} from '../../integrations/irembo-pay/irembopay-invoice.service';
import {
  IremboInvoice,
  IremboPayApiError,
  describeIremboError,
  isValidMsisdn,
  parseIremboDate,
} from '../../integrations/irembo-pay/irembo-pay.types';
import {
  PaymentChargeRequest,
  PaymentChargeResult,
  PaymentGatewayProvider,
  PaymentPromptResult,
  PaymentStatusResult,
} from '../payment-gateway.port';

export const IREMBOPAY_PROVIDER_KEY = 'irembopay';

/**
 * IremboPay behind the gateway port.
 *
 * The shape worth understanding: an *invoice* is the payable thing, and a MoMo
 * *push* is only one way to settle it. So a failed push is not a failed charge —
 * the invoice stays payable by card, bank or the payment link, and we return
 * PENDING with the push error as a message rather than throwing it away.
 */
@Injectable()
export class IremboPayProvider implements PaymentGatewayProvider {
  readonly code = PaymentMethodCode.IREMBOPAY;
  readonly providerName = 'IremboPay';

  private readonly logger = new Logger(IremboPayProvider.name);

  constructor(
    private readonly irembo: IremboPayService,
    private readonly config: IremboPayConfigService,
    private readonly invoices: IremboPayInvoiceService,
    private readonly products: ProviderProductsService,
  ) {}

  isConfigured(): Promise<boolean> {
    return this.config.isConfigured();
  }

  async charge(req: PaymentChargeRequest): Promise<PaymentChargeResult> {
    const cfg = await this.config.get();
    const currency = (req.currency ?? 'RWF').trim().toUpperCase();

    // IremboPay pushes MoMo prompts for RWF invoices only (BAD_DATA otherwise).
    // Refused before an invoice exists, rather than leaving the payer with a
    // USD invoice and a prompt that will never arrive.
    if (req.pushProvider && currency !== 'RWF') {
      throw new BadRequestException(
        `Mobile money is available for RWF payments only. Pay ${currency} by card.`,
      );
    }

    // One invoice can carry several payment items, which is how a whole cart is
    // settled by a single payment rather than one invoice per line.
    const lines =
      req.items && req.items.length > 0
        ? req.items
        : [
            {
              paymentTypeKey: req.paymentTypeKey,
              paymentTypeRateId: req.paymentTypeRateId,
              amount: req.amount,
              quantity: 1,
            },
          ];

    // Throws a BadRequest naming the Products tab when unmapped — an admin can
    // act on that, where a generic 500 only produces a support ticket.
    const resolved = await Promise.all(
      lines.map(async (line) => ({
        line,
        product: await this.products.resolveForCharge(IREMBOPAY_PROVIDER_KEY, line.paymentTypeKey, {
          rateId: line.paymentTypeRateId,
          currency,
          environment: cfg.environment,
        }),
      })),
    );

    // One invoice, one account — the account fixes the currency. Every line was
    // resolved in this currency, so a per-mapping override (rare: a dedicated
    // account for one service) is in it too; the first one found wins.
    const paymentAccount =
      resolved.find((r) => r.product.paymentAccountIdentifier)?.product.paymentAccountIdentifier ||
      (await this.config.accountForCurrency(currency));

    await this.assertWithinLimits(
      currency,
      lines.reduce((sum, l) => sum + l.amount * (l.quantity ?? 1), 0),
      cfg,
    );

    const expiryAt = req.expiresAt
      ? this.irembo.formatExpiry(req.expiresAt)
      : await this.irembo.defaultExpiry();

    let invoice: IremboInvoice;
    try {
      invoice = await this.irembo.createInvoice({
        transactionId: req.transactionId,
        paymentAccountIdentifier: paymentAccount,
        paymentItems: resolved.map(({ line, product }) => ({
          code: product.productCode,
          quantity: line.quantity ?? 1,
          unitAmount: line.amount,
        })),
        expiryAt,
        description: req.description,
        language: req.locale ?? cfg.defaultLanguage,
        customer: {
          name: req.payer.name,
          phoneNumber: req.payer.phone,
          email: req.payer.email,
        },
      });
    } catch (err) {
      // Idempotency: the same transactionId was already invoiced. Recover its
      // state instead of dead-ending, so a retried charge converges.
      if (err instanceof IremboPayApiError && err.code === 'DUPLICATE_TRANSACTION_ID') {
        this.logger.log(
          `[IremboPay] Duplicate transactionId ${req.transactionId} — returning the existing invoice`,
        );
        invoice = await this.irembo.getInvoice(req.transactionId);
      } else {
        throw err;
      }
    }

    const stored = await this.invoices.recordNewInvoice(invoice, {
      paymentTypeKey: req.paymentTypeKey,
      referenceId: req.referenceId,
      isTest: req.isTest ?? cfg.isTestMode,
      environment: cfg.environment,
      payerPhone: req.payer.phone,
      initiatedBy: req.initiatedBy,
    });

    let status = toGatewayStatus(stored.paymentStatus);
    let message = `Invoice ${invoice.invoiceNumber} created`;
    let responseCode: string = stored.paymentStatus;

    let pushSent: boolean | undefined;
    if (req.pushProvider && status === 'PENDING') {
      const push = await this.tryPush(invoice.invoiceNumber, req.payer.phone, req.pushProvider);
      message = push.message;
      if (push.code) responseCode = push.code;
      pushSent = push.sent;
    }

    // The invoice may already have been paid (a duplicate-id recovery, or a
    // very fast payer) — never downgrade that to PENDING.
    status = toGatewayStatus(stored.paymentStatus);

    return {
      provider: IREMBOPAY_PROVIDER_KEY,
      status,
      providerReference: invoice.invoiceNumber,
      // Our id, not the invoice number: the callback carries `transactionId`,
      // so this is what the domain webhook services can actually match on.
      domainReference: req.transactionId,
      transactionId: req.transactionId,
      paymentLinkUrl: invoice.paymentLinkUrl ?? stored.paymentLinkUrl ?? undefined,
      publicKey: cfg.publicKey,
      widgetScriptUrl: cfg.widgetScriptUrl,
      responseCode,
      message,
      pushSent,
      raw: invoice as unknown as Record<string, unknown>,
    };
  }

  /**
   * IremboPay's per-transaction and daily processing limits for the merchant.
   * Checked before invoicing, so a donor over the limit is told so plainly
   * rather than handed an invoice the gateway will not settle. The daily check
   * counts what has already been paid today; pending invoices are not counted,
   * since most of them are never paid.
   */
  private async assertWithinLimits(
    currency: string,
    amount: number,
    cfg: {
      limits: Record<string, { perTransaction: number; daily: number }>;
      environment: 'sandbox' | 'production';
    },
  ): Promise<void> {
    const limit = cfg.limits[currency];
    if (!limit) return; // an unknown currency is refused by accountForCurrency()

    const fmt = (n: number) => `${n.toLocaleString('en-US')} ${currency}`;
    if (amount > limit.perTransaction) {
      throw new BadRequestException(
        `A single payment cannot exceed ${fmt(limit.perTransaction)}. Split it into smaller payments.`,
      );
    }
    const paidToday = await this.invoices.paidTotalToday(currency, cfg.environment);
    if (paidToday + amount > limit.daily) {
      this.logger.warn(
        `[IremboPay] daily ${currency} limit reached: ${fmt(paidToday)} paid today, ${fmt(amount)} requested, limit ${fmt(limit.daily)}`,
      );
      throw new BadRequestException(
        `Online payments in ${currency} have reached today's limit. Please try again tomorrow.`,
      );
    }
  }

  /** `reference` is an invoiceNumber or our own transactionId — both resolve. */
  async getStatus(reference: string): Promise<PaymentStatusResult> {
    const invoice = await this.irembo.getInvoice(reference);
    const change = await this.invoices.applyInvoiceState(invoice, 'reconciliation');
    const status = change?.resolvedStatus ?? toGatewayStatus(invoice.paymentStatus);

    return {
      status,
      providerReference: invoice.invoiceNumber ?? reference,
      paidAt: parseIremboDate(invoice.paidAt),
      paidAmount: invoice.paidAmount !== undefined ? Number(invoice.paidAmount) : undefined,
      balance: invoice.balance !== undefined ? Number(invoice.balance) : undefined,
      providerPaymentMethod: invoice.paymentMethod,
      responseCode: invoice.paymentStatus,
      message:
        status === 'SUCCESSFUL'
          ? `Paid via ${invoice.paymentMethod ?? 'IremboPay'}`
          : status === 'FAILED'
            ? 'Invoice expired before payment'
            : 'Awaiting payment',
    };
  }

  /**
   * Pushes again on the invoice that is already there.
   *
   * Asks IremboPay where the invoice stands first: the earlier prompt may have
   * been approved in the meantime, and prompting for a paid invoice would ask
   * the payer for money they have already sent.
   */
  async resendPush(
    reference: string,
    phone: string,
    network: 'MTN' | 'AIRTEL',
  ): Promise<PaymentPromptResult> {
    const current = await this.getStatus(reference);
    if (current.status !== 'PENDING') {
      return {
        status: current.status,
        sent: false,
        responseCode: current.responseCode,
        message: current.message,
      };
    }

    const push = await this.tryPush(current.providerReference, phone, network);
    return {
      status: 'PENDING',
      sent: push.sent,
      responseCode: push.code ?? current.responseCode,
      message: push.message,
    };
  }

  /**
   * A push failure is recorded and reported, never rethrown: the invoice behind
   * it is still payable by every other channel, and throwing here would discard
   * a perfectly good invoice the payer could still settle.
   */
  private async tryPush(
    invoiceNumber: string,
    phone: string | undefined,
    network: 'MTN' | 'AIRTEL',
  ): Promise<{ sent: boolean; message: string; code?: string }> {
    if (!phone || !isValidMsisdn(phone)) {
      return {
        sent: false,
        message: `Invoice ${invoiceNumber} created. No MoMo prompt was sent — "${phone ?? ''}" is not a valid Rwandan mobile number. The invoice is still payable by card, bank or payment link.`,
        code: 'BAD_PHONE_NUMBER',
      };
    }

    try {
      await this.irembo.initiateMomoPush({
        accountIdentifier: phone,
        paymentProvider: network,
        invoiceNumber,
      });
      return {
        sent: true,
        message: `MoMo prompt sent to ${phone}. Approve it on your phone.`,
      };
    } catch (err) {
      const apiError = err instanceof IremboPayApiError ? err : null;
      const detail = apiError
        ? describeIremboError(apiError.code, apiError.detail)
        : (err as Error).message;

      this.logger.warn(
        `[IremboPay] MoMo push failed for invoice ${invoiceNumber} (code=${apiError?.code ?? '-'}) — invoice remains payable`,
      );

      return {
        sent: false,
        message: `${detail} The invoice is still payable by card, bank or payment link.`,
        code: apiError?.code,
      };
    }
  }
}
