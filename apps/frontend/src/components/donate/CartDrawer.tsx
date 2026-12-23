'use client';

import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import {
  X, Trash2, Lock, Repeat, ShoppingBag, ArrowRight, Sparkles,
  Smartphone, Loader2, AlertCircle, RefreshCw, CheckCircle2,
  CreditCard, Landmark, Wallet, ShieldCheck,
} from 'lucide-react';
import { PhoneInput, toE164, toLocalPhone } from '@/components/ui/PhoneInput';
import { MIN_GIFT } from '@/contexts/DonationCartContext';
import { cn } from '@/lib/utils';
import { paymentSettingsApi } from '@/lib/paymentSettingsApi';
import { IremboPayWidget } from '@/components/payments/IremboPayWidget';
import {
  acceptedMethodsFor,
  MOMO_METHODS,
  type AcceptedMethod,
} from '@/components/payments/acceptedMethods';
import { IremboInvoiceHandle, IremboPaymentPhase } from '@/hooks/useIremboPayment';
import { money, type CartItem } from './donateData';
import { donationsApi } from '@/lib/donationsApi';
import { buildDonationMessage } from '@/lib/donationMeta';
import type { DonationSummary } from './SuccessState';

type Phase = 'form' | 'waiting' | 'timeout' | 'failed';
/** A prompt to the donor's phone, or IremboPay's sheet for card and bank. */
type PayMethod = 'momo' | 'card';


const METHOD_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  momo: Smartphone,
  card: CreditCard,
  bank: Landmark,
  paypal: Wallet,
};

const METHOD_LABELS: Record<string, string> = {
  momo: 'Mobile Money',
  card: 'Card',
  bank: 'Bank Transfer',
  paypal: 'PayPal',
};

/**
 * A number a Mobile Money prompt can be sent to: a Rwandan MTN (078, 079) or
 * Airtel (072, 073) line. Anything else would raise an invoice and then send
 * nothing, leaving the donor waiting for a prompt that is not coming.
 */
function isMomoNumber(phone: string): boolean {
  return /^\+2507[2389]\d{7}$/.test(toE164(phone.trim()));
}

// ── Waiting screen (inside drawer body) ──────────────────────────────────────

const POLL_INTERVAL_S = 3;
const MAX_POLL_ATTEMPTS = 30; // 90 seconds then show timeout state

function WaitingScreen({
  phone,
  total,
  currency,
  checkCount,
  onCancel,
  onResend,
  onPayAnotherWay,
  payAnotherWayLabel,
  isResending,
  error,
}: {
  phone: string;
  total: number;
  currency: string;
  /** Incremented by the parent each time a real gateway check fires. */
  checkCount: number;
  onCancel: () => void;
  onResend: () => void;
  /** Omitted when the gateway has no hosted sheet to fall back on. */
  onPayAnotherWay?: () => void;
  payAnotherWayLabel?: string;
  isResending: boolean;
  error?: string;
}) {
  const [countdown, setCountdown] = useState(POLL_INTERVAL_S);
  const [isChecking, setIsChecking] = useState(false);

  // Reset countdown and briefly flash "Checking…" each time a real check fires
  useEffect(() => {
    setIsChecking(true);
    setCountdown(POLL_INTERVAL_S);
    const t = setTimeout(() => setIsChecking(false), 900);
    return () => clearTimeout(t);
  }, [checkCount]);

  // Tick down every second between checks
  useEffect(() => {
    if (isChecking) return;
    const id = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [isChecking]);

  return (
    <div className="flex h-full flex-col items-center justify-center px-6 py-8 text-center">
      {/* Pulse animation */}
      <div className="relative mb-8">
        {[0, 0.5, 1].map((delay, i) => (
          <div
            key={i}
            className="absolute inset-0 rounded-full bg-rmc-green/20 animate-ping"
            style={{ animationDelay: `${delay}s`, animationDuration: '2s' }}
          />
        ))}
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-rmc-green-light ring-4 ring-rmc-green/20">
          <Smartphone className="h-9 w-9 text-rmc-green" />
        </div>
      </div>

      <h3 className="mb-2 text-lg font-bold text-gray-900">Approve on your phone</h3>
      <p className="mb-1 text-sm text-gray-600">
        A payment request of <span className="font-bold text-gray-900">{money(currency, total)}</span> has been sent to:
      </p>
      <p className="mb-5 rounded-full bg-gray-100 px-4 py-1.5 text-sm font-bold tabular-nums text-gray-800">
        {phone}
      </p>

      {/* Live status indicator */}
      <div className={`mb-5 flex items-center gap-2.5 rounded-lg border px-4 py-3 transition-colors duration-300 ${
        isChecking
          ? 'border-rmc-green/30 bg-rmc-green-light/50'
          : 'border-amber-200 bg-amber-50'
      }`}>
        <Loader2 className={`h-4 w-4 shrink-0 animate-spin ${isChecking ? 'text-rmc-green' : 'text-amber-500'}`} />
        <p className={`text-[12.5px] font-medium ${isChecking ? 'text-rmc-green-dark' : 'text-amber-700'}`}>
          {isChecking
            ? 'Checking payment status…'
            : countdown > 0
              ? `Checking again in ${countdown}s…`
              : 'Checking payment status…'}
        </p>
      </div>

      <p className="mb-5 text-[12px] text-gray-400">
        Approve the MoMo prompt on your phone — this page will update automatically.
      </p>

      {error && (
        <div className="mb-4 flex w-full items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-left">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
          <p className="text-[12.5px] text-red-600">{error}</p>
        </div>
      )}

      <div className="flex w-full flex-col gap-2.5">
        <button
          type="button"
          onClick={onResend}
          disabled={isResending}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-rmc-green px-4 py-2.5 text-sm font-bold text-rmc-green transition-colors hover:bg-rmc-green-light/50 disabled:opacity-50"
        >
          {isResending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          Resend payment request
        </button>
        {/* The prompt can fail to arrive for reasons this page never hears
            about. The invoice behind it is still payable, so offer that
            instead of leaving "wait" and "ask again" as the only choices. */}
        {onPayAnotherWay && (
          <button
            type="button"
            onClick={onPayAnotherWay}
            disabled={isResending}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50 disabled:opacity-50"
          >
            <CreditCard className="h-4 w-4" />
            {payAnotherWayLabel}
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-gray-400 underline-offset-2 transition-colors hover:text-gray-600 hover:underline"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * One way to pay, in the choice at the top of the payment column.
 *
 * A real radio button inside its label, so the pair works from the keyboard
 * and reads as a group to a screen reader. The brands are listed on the option
 * itself: "Card or bank" alone did not tell a donor that their Visa works here.
 */
function MethodOption({
  value,
  selected,
  onSelect,
  icon: Icon,
  title,
  note,
  brands,
}: {
  value: PayMethod;
  selected: boolean;
  onSelect: (value: PayMethod) => void;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  /** A short aside after the title, such as who takes the payment. */
  note?: string;
  brands: readonly AcceptedMethod[];
}) {
  return (
    <label
      className={cn(
        'relative flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors duration-200',
        'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-rmc-green',
        'has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60',
        selected
          ? 'border-rmc-green bg-rmc-green-light/40 ring-1 ring-rmc-green'
          : 'border-gray-300 bg-white hover:border-rmc-green/60 hover:bg-rmc-green-light/20',
      )}
    >
      <input
        type="radio"
        name="donation-payment-method"
        value={value}
        checked={selected}
        onChange={() => onSelect(value)}
        className="sr-only"
      />
      <span
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-200',
          selected ? 'bg-rmc-green text-white' : 'bg-gray-100 text-gray-500',
        )}
        aria-hidden="true"
      >
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-[13.5px] font-bold text-gray-900">{title}</span>
          {note && <span className="text-[11px] font-medium text-gray-500">{note}</span>}
        </span>
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          {brands.map(({ label, dot }) => (
            <span
              key={label}
              className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-gray-600 ring-1 ring-gray-200"
            >
              <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dot)} aria-hidden="true" />
              {label}
            </span>
          ))}
        </span>
      </span>
      <span
        className={cn(
          'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-200',
          selected ? 'border-rmc-green bg-rmc-green' : 'border-gray-300 bg-white',
        )}
        aria-hidden="true"
      >
        {selected && <span className="h-2 w-2 rounded-full bg-white" />}
      </span>
    </label>
  );
}

/**
 * The amount on a cart line, editable in place.
 *
 * Kept as local text while typing so a half-typed "1" is not committed as a
 * 1 RWF gift, then validated on blur or Enter. An invalid or below-minimum
 * entry reverts to the last good value rather than erroring at the donor —
 * there is nothing for them to fix that reverting does not already do.
 */
function AmountField({
  value,
  currency,
  label,
  onCommit,
}: {
  value: number;
  currency: string;
  label: string;
  onCommit: (amount: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [editing, setEditing] = useState(false);

  // Follow external changes (currency switch, cart restore) unless the donor is
  // mid-edit, where overwriting the field under them would be hostile.
  useEffect(() => {
    if (!editing) setDraft(String(value));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const parsed = Number(draft.replace(/[^\d]/g, ''));
    if (!Number.isFinite(parsed) || parsed < MIN_GIFT) {
      setDraft(String(value));
      return;
    }
    setDraft(String(parsed));
    if (parsed !== value) onCommit(parsed);
  };

  return (
    <label className="flex shrink-0 items-center gap-1 rounded-lg border border-transparent bg-gray-50/80 px-2 py-1 transition-colors focus-within:border-rmc-green/40 focus-within:bg-white focus-within:ring-2 focus-within:ring-rmc-green/15 hover:border-gray-200">
      <span className="sr-only">{`Amount for ${label}`}</span>
      <span className="text-[11px] font-semibold uppercase text-gray-400">{currency}</span>
      <input
        type="text"
        inputMode="numeric"
        value={draft}
        onFocus={(e) => {
          setEditing(true);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setDraft(String(value));
            setEditing(false);
            e.currentTarget.blur();
          }
        }}
        // Grows with the number instead of a fixed box that truncates or
        // leaves a gap: cart amounts range from 100 to seven figures.
        style={{ width: `${Math.max(draft.length, 3) + 0.5}ch` }}
        className="bg-transparent text-right text-[13px] font-bold tabular-nums text-gray-900 outline-none"
      />
    </label>
  );
}

// ── Main drawer ───────────────────────────────────────────────────────────────

export function CartDrawer({
  open,
  onClose,
  items,
  currency,
  total,
  niyyahLabel,
  niyyah,
  locale,
  onRemove,
  onAmountChange,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  items: CartItem[];
  currency: string;
  total: number;
  niyyahLabel: string;
  niyyah: string;
  locale: string;
  onRemove: (id: string) => void;
  /** Omitted when the drawer is showing a direct gift rather than the cart. */
  onAmountChange?: (id: string, amount: number) => void;
  onSuccess: (summary: DonationSummary) => void;
}) {
  const t = useTranslations('donate');

  // Donor form state
  const [recurring, setRecurring] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [anonymous, setAnonymous] = useState(false);

  // Payment flow
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  /**
   * The backend has confirmed the payment. The donor goes straight to the
   * thank-you page: a popup used to sit in between, repeating what that page
   * says and holding them on a 20-second countdown.
   */
  const [confirmed, setConfirmed] = useState(false);
  const [confirmedTotal, setConfirmedTotal] = useState(0);
  /**
   * What the open payment is actually for, frozen when the invoice is created.
   *
   * The basket stays editable while the payment sheet is open, so reading
   * `items` at confirmation time would put whatever the cart says *now* on the
   * receipt — not what the donor was charged.
   */
  const [checkout, setCheckout] = useState<{
    items: CartItem[];
    total: number;
    transactionId: string;
    invoiceNumber: string | null;
    /** How it is being paid right now — what the receipt will say. */
    channel: 'momo' | 'card';
    /** How the invoice was raised. Only a 'momo' one carries a number to prompt. */
    raisedAs: 'momo' | 'card';
    /** The donations this one payment settles, for the status check. */
    donationIds: string[];
    basketKey: string;
    donorKey: string;
    /** Opens this same invoice in the hosted sheet. Null when there is none. */
    handle: IremboInvoiceHandle | null;
  } | null>(null);

  /** Identifies the basket an invoice was raised for: what, how much, how often. */
  const basketKey = useMemo(
    () => JSON.stringify([currency, recurring, items.map((it) => [it.id, it.amount])]),
    [currency, recurring, items],
  );
  /** Identifies whose gift the invoice was recorded as. */
  const donorKey = useMemo(
    () => JSON.stringify([anonymous, name.trim(), email.trim(), phone.trim()]),
    [anonymous, name, email, phone],
  );
  const [checkCount, setCheckCount] = useState(0);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [widgetSupported, setWidgetSupported] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [cardInvoice, setCardInvoice] = useState<IremboInvoiceHandle | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  /**
   * How the donor has chosen to pay, when both ways are on offer. The choice
   * sits at the top of the payment column, both options the same size: as a
   * pale second button under "Pay with Mobile Money", the card option went
   * unseen, and donors took the site for Mobile Money only.
   */
  const [method, setMethod] = useState<PayMethod>('momo');
  /** The payer has paid and the backend has not answered yet, or has just said yes. */
  const [settling, setSettling] = useState(false);
  const trackWidgetPhase = useCallback(
    (widgetPhase: IremboPaymentPhase) =>
      setSettling(widgetPhase === 'confirming' || widgetPhase === 'confirmed'),
    [],
  );

  // Whether card/bank is on offer is the gateway's answer, not ours: a gateway
  // with no hosted widget — or none configured at all — must not show a card
  // option the payer cannot actually complete.
  useEffect(() => {
    let alive = true;
    paymentSettingsApi
      .getPublicPaymentConfig()
      .then((c) => {
        if (!alive) return;
        setWidgetSupported(c.supportsWidget);
        setPushSupported(c.supportsMomoPush);
      })
      .catch(() => {
        if (!alive) return;
        setWidgetSupported(false);
        setPushSupported(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  /*
   * Mobile Money comes first: the donor types their number once, here, and the
   * prompt goes straight to their phone. Going through the hosted sheet for it
   * meant picking a method and typing the same number a second time.
   *
   * A prompt can only settle an RWF invoice, so other currencies go to the
   * sheet. With no sheet at all, the prompt is the only way to pay — which is
   * what this drawer did before the sheet existed.
   */
  const momoOffered = !widgetSupported || (pushSupported && currency === 'RWF');
  /** Both a prompt and the sheet can settle this basket, so the donor picks. */
  const methodChoice = momoOffered && widgetSupported;
  /** What the main button does: with one way to pay, that way. */
  const payingInSheet = !momoOffered || (methodChoice && method === 'card');
  /** What the sheet takes besides the two networks a prompt already covers. */
  const sheetBrands = useMemo(
    () => acceptedMethodsFor(currency).filter((m) => !MOMO_METHODS.includes(m)),
    [currency],
  );
  /** The number as a donor writes it, for messages: 0780000000. */
  const displayPhone = phone.trim() ? `0${toLocalPhone(phone)}` : '';

  // Lock body scroll while drawer is open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  // Stop polling on unmount
  useEffect(() => () => { if (pollingRef.current) clearInterval(pollingRef.current); }, []);

  const stopPolling = () => {
    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
  };

  const startPolling = useCallback((ids: string[]) => {
    stopPolling();
    let remaining = [...ids];
    let attempts = 0;

    const tick = async () => {
      attempts += 1;
      setCheckCount((c) => c + 1);
      const results = await Promise.all(remaining.map((id) => donationsApi.checkStatus(id).catch(() => null)));
      const next: string[] = [];
      let anyFailed = false;
      results.forEach((d, i) => {
        if (!d || d.status === 'pending') next.push(remaining[i]);
        else if (d.status === 'failed') anyFailed = true;
      });
      remaining = next;

      if (remaining.length === 0) {
        stopPolling();
        if (anyFailed) {
          setPhase('failed');
          setError('Payment failed. Please check your MoMo balance and try again.');
        } else {
          setConfirmed(true);
        }
      } else if (anyFailed) {
        stopPolling();
        setPhase('failed');
        setError('Payment failed. Please check your MoMo balance and try again.');
      } else if (attempts >= MAX_POLL_ATTEMPTS) {
        // The gateway hasn't resolved in 90s — show the timeout state.
        // The backend reconciliation job updates the record when it does.
        stopPolling();
        setPhase('timeout');
      }
    };

    pollingRef.current = setInterval(tick, POLL_INTERVAL_S * 1000);
    tick();
  }, []);

  /**
   * The basket as API payloads. Shared by checkout and resend so they cannot drift.
   *
   * `channel` labels how the basket is actually paid. It used to be hard-coded
   * to `'momo'` even on the card path, which recorded every card donation as a
   * MoMo one — and left the backend deciding the payment route from a value the
   * card flow never meant.
   */
  const buildCartItems = useCallback(
    (e164Phone: string, channel: 'momo' | 'card' = 'momo') =>
      items.map((it) => ({
        campaignSlug: it.campaignSlug,
        amount: it.amount,
        currency,
        frequency: (recurring ? 'monthly' : 'once') as 'monthly' | 'once',
        paymentMethod: channel,
        donorName: anonymous ? undefined : name.trim() || undefined,
        donorEmail: email.includes('@') ? email.trim() : undefined,
        donorPhone: e164Phone,
        isAnonymous: anonymous,
        message: buildDonationMessage({ niyyah, category: it.category, fund: it.fundKey }),
      })),
    [items, currency, recurring, anonymous, name, email, niyyah],
  );

  /**
   * Raises one invoice for the basket and asks the donor's network to prompt
   * their phone. Shared by the first request and a resend, so the two cannot
   * read the answer differently.
   */
  const requestPrompt = useCallback(async () => {
    const e164Phone = toE164(phone.trim());
    // One payment for the whole basket: a single MoMo prompt rather than one
    // per item, and the only shape a card/bank widget can settle.
    const cart = await donationsApi.donateCart(buildCartItems(e164Phone), 'momo');
    const pending = cart.donations.filter((d) => d.status === 'pending').map((d) => d.id);
    const rejected = cart.donations.some((d) => d.status === 'failed' || d.status === 'refunded');

    setConfirmedTotal(total);
    setCheckout({
      items,
      total,
      transactionId: cart.transactionId,
      invoiceNumber: cart.invoiceNumber ?? null,
      channel: 'momo',
      raisedAs: 'momo',
      donationIds: pending,
      basketKey,
      donorKey,
      handle: cart.invoiceNumber
        ? {
            transactionId: cart.transactionId,
            invoiceNumber: cart.invoiceNumber,
            publicKey: cart.publicKey ?? undefined,
            widgetScriptUrl: cart.widgetScriptUrl ?? undefined,
            paymentLinkUrl: cart.paymentLinkUrl ?? undefined,
          }
        : null,
    });
    setPendingIds(pending);
    setCheckCount(0);

    if (pending.length === 0) {
      if (rejected) {
        // The gateway refused the payment outright.
        setPhase('failed');
        setError(t('cart.error'));
      } else {
        // The gateway confirmed synchronously (or none is configured in dev).
        setConfirmed(true);
      }
      return;
    }

    // The invoice exists but nothing went to the phone — a wrong number, a
    // wallet that cannot cover the amount, a network that would not take it.
    // "Approve on your phone" would be an instruction nobody can follow, so
    // say what happened and leave both ways to pay in reach.
    //
    // Only an explicit `false`: a backend from before this flag does not say,
    // and it did send the prompt.
    if (cart.promptSent === false) {
      setPhase('failed');
      setError(t('cart.promptNotSent', { phone: displayPhone, amount: money(currency, total) }));
      return;
    }

    setPhase('waiting');
    startPolling(pending);
  }, [
    phone,
    buildCartItems,
    total,
    items,
    basketKey,
    donorKey,
    t,
    displayPhone,
    currency,
    startPolling,
  ]);

  /**
   * The unpaid invoice a prompt was already raised for, when it is for this
   * same basket and this same donor — the one any retry has to go back to.
   */
  const openPrompt =
    checkout &&
    checkout.raisedAs === 'momo' &&
    checkout.transactionId &&
    checkout.donationIds.length > 0 &&
    checkout.basketKey === basketKey &&
    checkout.donorKey === donorKey
      ? checkout
      : null;

  /**
   * Asks for the prompt once more on the invoice that is already open.
   *
   * Every retry used to raise a new invoice. A donor who asked again because
   * the first prompt was slow then had two prompts for one gift, and approving
   * both charged them twice. One invoice can only be paid once.
   *
   * Resolves false when there is nothing to prompt again — no open invoice, a
   * backend that cannot do it, or an invoice that has expired — and the caller
   * raises a new one.
   */
  const promptAgain = useCallback(async (): Promise<boolean> => {
    if (!openPrompt) return false;
    const answer = await donationsApi.resendCartPrompt(openPrompt.transactionId);
    if (!answer || answer.status === 'failed' || answer.status === 'refunded') return false;

    setCheckout({ ...openPrompt, channel: 'momo' });
    if (answer.status === 'pending' && !answer.promptSent) {
      setPhase('failed');
      setError(t('cart.promptNotSent', { phone: displayPhone, amount: money(currency, total) }));
      return true;
    }
    // Sent — or the first prompt was approved meanwhile, which the status
    // check about to run will confirm.
    setCheckCount(0);
    setPhase('waiting');
    startPolling(openPrompt.donationIds);
    return true;
  }, [openPrompt, t, displayPhone, currency, total, startPolling]);

  const initiatePayment = useCallback(async () => {
    if (total <= 0 || submitting) return;
    // A direct MoMo push exists for RWF only; USD/EUR go through the card sheet.
    if (currency !== 'RWF') { setError(t('cart.momoRwfOnly')); return; }
    if (!phone.trim()) { setError(t('cart.phoneRequired')); return; }
    // Before any invoice is raised: one for a number that cannot be prompted
    // is a pending donation that will never be paid.
    if (!isMomoNumber(phone)) { setError(t('cart.phoneInvalid')); return; }

    setSubmitting(true);
    setError('');
    try {
      if (!(await promptAgain())) await requestPrompt();
    } catch {
      setError(t('cart.error'));
    } finally {
      setSubmitting(false);
    }
  }, [total, submitting, currency, phone, t, promptAgain, requestPrompt]);

  /**
   * Checks out the basket for card/bank.
   *
   * Creates the same donations as the MoMo path but asks for no prompt; the
   * payer settles the single invoice in the hosted widget instead. Confirmation
   * still comes from the backend, never from the widget's callback.
   */
  const payByCard = useCallback(async () => {
    if (total <= 0 || cardBusy) return;
    setCardBusy(true);
    setError('');
    setPhase('form');
    try {
      const e164Phone = phone.trim() ? toE164(phone.trim()) : '';
      const cart = await donationsApi.donateCart(buildCartItems(e164Phone, 'card'), 'card');

      if (!cart.invoiceNumber) {
        setError('Payment is unavailable right now. Please try again shortly.');
        return;
      }
      const handle: IremboInvoiceHandle = {
        transactionId: cart.transactionId,
        invoiceNumber: cart.invoiceNumber,
        publicKey: cart.publicKey ?? undefined,
        widgetScriptUrl: cart.widgetScriptUrl ?? undefined,
        paymentLinkUrl: cart.paymentLinkUrl ?? undefined,
      };
      setCardInvoice(handle);
      setPendingIds(cart.donations.map((d) => d.id));
      // Without these the thank-you page and the receipt both read the
      // initial 0 and announced a gift of "RWF 0".
      setConfirmedTotal(total);
      setCheckout({
        items,
        total,
        transactionId: cart.transactionId,
        invoiceNumber: cart.invoiceNumber,
        channel: 'card',
        raisedAs: 'card',
        donationIds: cart.donations.map((d) => d.id),
        basketKey,
        donorKey,
        handle,
      });
    } catch {
      setError(t('cart.error'));
    } finally {
      setCardBusy(false);
    }
  }, [total, cardBusy, phone, buildCartItems, t, items, basketKey, donorKey]);

  /**
   * Opens the hosted sheet: Airtel, card, bank and the rest.
   *
   * When a Mobile Money request has already raised an invoice for this very
   * basket and donor, that invoice is still unpaid and still payable, so the
   * sheet opens on it. Raising a second one would leave the first behind as a
   * pending donation nobody is going to pay.
   */
  const payAnotherWay = useCallback(() => {
    // Asked for from the waiting screen too. If the donor lands back on the
    // form, it should still show the way to pay they last asked for.
    setMethod('card');
    if (
      checkout?.handle &&
      checkout.basketKey === basketKey &&
      checkout.donorKey === donorKey
    ) {
      stopPolling();
      setError('');
      setPhase('form');
      // Paid in the sheet, the method is the payer's choice there — not MoMo.
      setCheckout({ ...checkout, channel: 'card' });
      setCardInvoice(checkout.handle);
      return;
    }
    void payByCard();
  }, [checkout, basketKey, donorKey, payByCard]);

  /** From the hosted sheet back to the Mobile Money form. */
  const backToMomo = () => {
    setCardInvoice(null);
    setMethod('momo');
    setError('');
    setPhase('form');
  };

  const chooseMethod = (next: PayMethod) => {
    setMethod(next);
    // What went wrong with one way to pay says nothing about the other.
    setError('');
    setPhase('form');
  };

  const handleResend = async () => {
    if (isResending || submitting) return;
    setIsResending(true);
    setPhase('waiting');
    setError('');
    stopPolling();
    try {
      if (!(await promptAgain())) await requestPrompt();
    } catch {
      // Back to the form: the waiting screen would sit there polling nothing.
      setPhase('failed');
      setError(t('cart.error'));
    } finally {
      setIsResending(false);
    }
  };

  const handleCancel = () => {
    stopPolling();
    setPhase('form');
    setError('');
  };

  /** Hands the paid gift to the thank-you page and clears the drawer for the next one. */
  const finishCheckout = useCallback(() => {
    setConfirmed(false);
    stopPolling();

    const now = new Date();
    const paid = checkout ?? {
      items,
      total: confirmedTotal || total,
      transactionId: '',
      invoiceNumber: null,
      channel: 'momo' as const,
    };
    const summary: DonationSummary = {
      // The payment's own id — the one the back office and IremboPay both hold.
      // It used to be a number invented here that existed nowhere else, so a
      // donor quoting their receipt could not be matched to a payment.
      reference: paid.transactionId || `RMC-${now.getTime().toString(36).toUpperCase()}`,
      invoiceNumber: paid.invoiceNumber ?? undefined,
      // The made-up fallback above exists only on this page; nothing can verify it.
      verifiable: Boolean(paid.transactionId),
      dateStr: now.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      items: paid.items,
      currency,
      total: paid.total,
      recurring,
      // The payer picks MTN, Airtel, card or bank inside IremboPay's sheet, and
      // that choice is not reported back to this page. Claiming "Mobile Money"
      // for a card payment would put a false statement on a receipt.
      methodName: paid.channel === 'card' ? t('receipt.methodOnline') : t('methods.momo.title'),
      niyyahLabel,
      // An anonymous gift carries no identifying detail at all, phone included.
      donorName: anonymous ? undefined : name.trim() || undefined,
      donorPhone: anonymous || !phone.trim() ? undefined : toE164(phone.trim()),
      donorEmail: anonymous || !email.includes('@') ? undefined : email.trim(),
      pendingPaymentIds: [],
    };

    onSuccess(summary);
    onClose();
    setPhase('form');
    setPhone('');
    setName('');
    setEmail('');
    setAnonymous(false);
    setRecurring(false);
    setPendingIds([]);
    setCheckout(null);
    // The invoice is settled. Left in place it would greet the donor's next
    // gift: the drawer stays mounted, so it would reopen this paid invoice,
    // be told "already paid", and report the new gift as received — with
    // nothing charged and no donation recorded.
    setCardInvoice(null);
    setSettling(false);
    setMethod('momo');
  }, [
    items,
    currency,
    confirmedTotal,
    total,
    checkout,
    recurring,
    niyyahLabel,
    anonymous,
    name,
    phone,
    email,
    t,
    onSuccess,
    onClose,
  ]);

  // An invoice is for one basket. Once the donor changes an amount, adds or
  // removes a gift, or switches to monthly, the open invoice is for something
  // else — paying it would charge the old total while this panel shows the new
  // one. Drop it, so "Pay" raises a fresh invoice for what is in the basket now.
  //
  // Not while a payment on it is being confirmed, though: the money has left
  // the donor's account, and dropping the invoice then would lose the
  // confirmation and show them a "Pay" button for a gift they already made.
  useEffect(() => {
    if (!cardInvoice || !checkout || confirmed || settling) return;
    if (checkout.basketKey === basketKey) return;
    setCardInvoice(null);
    setCheckout(null);
    setPendingIds([]);
  }, [basketKey, cardInvoice, checkout, confirmed, settling]);

  // Confirmation arrives from a poll or from the widget, neither of which can
  // see this render's state. They raise the flag; the summary is built here,
  // from what the drawer holds now.
  useEffect(() => {
    if (confirmed) finishCheckout();
  }, [confirmed, finishCheckout]);

  const empty = items.length === 0;

  /*
    Anchors the payment column instead of leaving it trailing into empty space,
    and does it with something a donor uses: a recap of what they are about to
    be charged. Two columns only: on a phone the payment column comes first,
    and the recap would sit directly above the gifts it recaps.
  */
  const recap = (
    <div className="mt-auto hidden rounded-xl border border-gray-100 bg-gray-50/70 p-4 text-[12.5px] md:block">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-gray-500">
          {items.length} {items.length === 1 ? 'gift' : 'gifts'}
        </span>
        <span className="font-bold tabular-nums text-gray-900">{money(currency, total)}</span>
      </div>
      {recurring && (
        <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-rmc-green">
          <Repeat className="h-3 w-3 shrink-0" />
          Renews every month — pause any time
        </div>
      )}
      <p className="mt-3 flex items-start gap-1.5 border-t border-gray-200/70 pt-2.5 text-[11px] leading-relaxed text-gray-400">
        <ShieldCheck className="mt-px h-3 w-3 shrink-0" />
        Secured by IremboPay — regulated by BNR, PCI-DSS compliant.
      </p>
    </div>
  );

  return (
    <>
      <div className={`fixed inset-0 z-[70] ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
        {/* Overlay */}
        <div
          onClick={onClose}
          className={`absolute inset-0 bg-black/50 backdrop-blur-sm transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0'}`}
        />

        {/* Panel */}
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Your donation gift"
          className={`absolute right-0 top-0 flex h-full w-full max-w-2xl lg:max-w-3xl flex-col bg-white shadow-2xl transition-transform duration-300 ${
            open ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          {/* Header */}
          <div className="relative flex items-center justify-between bg-rmc-green-deep px-5 py-4 text-white">
            <div className="pointer-events-none absolute inset-0 pattern-islamic opacity-10" />
            <div className="relative flex flex-col gap-0.5">
              <div className="flex items-center gap-2.5">
                <ShoppingBag className="h-5 w-5 text-rmc-gold-light" />
                <h2 className="text-base font-bold">{t('cart.title')}</h2>
              </div>
              {!empty && (
                <div className="ml-8 inline-flex items-center gap-1 text-[11px] text-rmc-gold-light/80">
                  <Sparkles className="h-3 w-3" />
                  {t('cart.intention', { niyyah: niyyahLabel })}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('cart.close')}
              className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body */}
          <div className="relative flex-1 overflow-y-auto">
            {/* Request-in-flight overlay */}
            {(submitting || isResending) && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-white/80 backdrop-blur-sm">
                <Loader2 className="h-8 w-8 animate-spin text-rmc-green" />
                <p className="text-[13px] font-semibold text-rmc-green-dark">
                  {isResending ? 'Resending payment request…' : 'Sending payment request…'}
                </p>
              </div>
            )}
            {empty ? (
              <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
                <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-gray-100 text-gray-300">
                  <ShoppingBag className="h-7 w-7" />
                </span>
                <p className="text-sm font-semibold text-gray-700">{t('cart.empty')}</p>
                <p className="mt-1 text-[12.5px] text-gray-400">{t('cart.emptyHint')}</p>
              </div>
            ) : phase === 'waiting' ? (
              <WaitingScreen
                phone={displayPhone}
                total={total}
                currency={currency}
                checkCount={checkCount}
                onCancel={handleCancel}
                onResend={handleResend}
                onPayAnotherWay={widgetSupported ? payAnotherWay : undefined}
                payAnotherWayLabel={t('cart.payOther')}
                isResending={isResending}
                error={error}
              />
            ) : phase === 'timeout' ? (
              <div className="flex h-full flex-col items-center justify-center px-6 py-8 text-center">
                <span className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50 ring-4 ring-amber-100">
                  <Loader2 className="h-8 w-8 text-amber-500" />
                </span>
                <h3 className="mb-2 text-base font-bold text-gray-900">Still waiting for confirmation</h3>
                <p className="mb-1 text-sm text-gray-600">
                  Your payment of <span className="font-bold text-gray-900">{money(currency, confirmedTotal)}</span> is being processed.
                </p>
                <p className="mb-6 text-[12.5px] leading-relaxed text-gray-400">
                  Mobile Money can take a few minutes to confirm. If you approved the prompt on your phone, your donation will be recorded automatically — you&apos;ll receive an SMS.
                </p>
                <div className="flex w-full flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={handleResend}
                    disabled={isResending}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-rmc-green px-4 py-2.5 text-sm font-bold text-rmc-green transition-colors hover:bg-rmc-green-light/50 disabled:opacity-50"
                  >
                    {isResending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    Try again with a new request
                  </button>
                  {/* Opens the invoice the prompt was for, so a payment that
                      is merely slow cannot be paid a second time. */}
                  {widgetSupported && (
                    <button
                      type="button"
                      onClick={payAnotherWay}
                      disabled={isResending}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50 disabled:opacity-50"
                    >
                      <CreditCard className="h-4 w-4" />
                      {t('cart.payOther')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="text-sm font-medium text-gray-400 underline-offset-2 transition-colors hover:text-gray-600 hover:underline"
                  >
                    Close — I&apos;ll wait for the SMS
                  </button>
                </div>
              </div>
            ) : (
              /* ── Desktop: 2-col grid so all content is visible without scrolling ── */
              <div className="grid h-full grid-cols-1 content-start md:grid-cols-[minmax(0,1fr)_minmax(300px,1.05fr)]">

                {/* LEFT: items + recurring + donor details */}
                <div className="px-5 py-4 space-y-4">
                  {/* Items */}
                  <div>
                    <p className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">Your gift</p>
                    <ul className="space-y-2">
                      {items.map((it) => (
                        <li key={it.id} className="group flex items-center gap-3 rounded-lg border border-gray-100 bg-white p-3 ring-1 ring-black/5 transition-colors hover:border-gray-200 hover:bg-gray-50/60">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-bold text-gray-900">{it.label}</p>
                            <p className="text-[11px] text-gray-400">{it.categoryTitle}</p>
                          </div>
                          {onAmountChange ? (
                            <AmountField
                              value={it.amount}
                              currency={currency}
                              label={it.label}
                              onCommit={(next) => onAmountChange(it.id, next)}
                            />
                          ) : (
                            <span className="shrink-0 text-[13px] font-bold tabular-nums text-gray-900">
                              {money(currency, it.amount)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemove(it.id)}
                            aria-label={t('cart.remove', { label: it.label })}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-300 opacity-60 transition-all hover:bg-red-50 hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Recurring */}
                  <button
                    type="button"
                    onClick={() => setRecurring(!recurring)}
                    aria-pressed={recurring}
                    className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-all duration-200 ${
                      recurring ? 'border-rmc-green bg-rmc-green-light/40 ring-1 ring-rmc-green/30' : 'border-gray-200 hover:border-rmc-green/40'
                    }`}
                  >
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${recurring ? 'bg-rmc-green text-white' : 'bg-gray-100 text-gray-400'}`}>
                      <Repeat className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-bold text-gray-900">{t('cart.monthly')}</span>
                      <span className="block text-[11px] text-gray-400">{t('cart.monthlyHint')}</span>
                    </span>
                    <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${recurring ? 'bg-rmc-green' : 'bg-gray-200'}`}>
                      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all ${recurring ? 'left-4' : 'left-0.5'}`} />
                    </span>
                  </button>

                  {/* Donor details */}
                  <div className="space-y-2">
                    <p className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">{t('cart.yourDetails')}</p>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      disabled={anonymous}
                      placeholder={anonymous ? t('cart.anonName') : t('cart.namePlaceholder')}
                      className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-[13px] text-gray-900 outline-none transition-colors focus:border-transparent focus:ring-2 focus:ring-rmc-green disabled:bg-gray-50 disabled:text-gray-400"
                    />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('cart.emailPlaceholder')}
                      className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-[13px] text-gray-900 outline-none transition-colors focus:border-transparent focus:ring-2 focus:ring-rmc-green"
                    />
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-gray-600">
                      <input
                        type="checkbox"
                        checked={anonymous}
                        onChange={(e) => setAnonymous(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-gray-300 accent-rmc-green"
                      />
                      {t('cart.giveAnon')}
                    </label>
                  </div>
                </div>

                {/*
                  RIGHT: payment. On a phone it comes first: below the gift
                  and the optional details, the choice of how to pay — and the
                  one field a Mobile Money payment needs — sat off the screen.
                */}
                <div className="order-first flex flex-col space-y-4 border-b border-gray-100 px-5 py-4 md:order-none md:min-h-full md:border-b-0 md:border-s">
                  {cardInvoice ? (
                    <>
                      <IremboPayWidget
                        autoOpen
                        invoice={cardInvoice}
                        amount={checkout?.total ?? total}
                        currency={currency}
                        checkStatus={(txn) =>
                          paymentSettingsApi.getPaymentStatus(txn).then((r) => r.status)
                        }
                        onConfirmed={() => setConfirmed(true)}
                        onPhaseChange={trackWidgetPhase}
                      />
                      {/* The sheet is a detour, not a commitment. Not while a
                          payment made in it is being confirmed, though. */}
                      {momoOffered && !settling && (
                        <button
                          type="button"
                          onClick={backToMomo}
                          className="-mx-2 inline-flex items-center gap-2 self-start rounded-lg px-2 py-1.5 text-[12.5px] font-medium text-rmc-green transition-colors hover:bg-rmc-green-light/40"
                        >
                          <Smartphone className="h-3.5 w-3.5 shrink-0" />
                          {t('cart.backToMomo')}
                        </button>
                      )}
                    </>
                  ) : methodChoice ? (
                    <>
                      <fieldset disabled={submitting || cardBusy} className="min-w-0">
                        <legend className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">
                          {t('cart.paymentMethod')}
                        </legend>
                        <div className="space-y-2">
                          <MethodOption
                            value="momo"
                            selected={method === 'momo'}
                            onSelect={chooseMethod}
                            icon={Smartphone}
                            title={t('methods.momo.title')}
                            brands={MOMO_METHODS}
                          />
                          <MethodOption
                            value="card"
                            selected={method === 'card'}
                            onSelect={chooseMethod}
                            icon={CreditCard}
                            title={t('cart.methodCard')}
                            note={t('cart.methodCardVia')}
                            brands={sheetBrands}
                          />
                        </div>
                      </fieldset>
                      {method === 'momo' ? (
                        <div>
                          <p className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">
                            {t('cart.phonePlaceholder')}
                          </p>
                          <PhoneInput
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            hint={t('cart.phoneHint')}
                          />
                        </div>
                      ) : (
                        <p className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 py-3 text-[12.5px] leading-relaxed text-gray-600">
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-rmc-green" aria-hidden="true" />
                          {t('cart.methodCardHint')}
                        </p>
                      )}
                      {recap}
                    </>
                  ) : momoOffered ? (
                    /* A gateway with no sheet: a prompt is the only way to pay. */
                    <div>
                      <p className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">
                        {t('cart.momoTitle')}
                      </p>
                      <PhoneInput
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        hint={t('cart.phoneHint')}
                      />
                      {/* Labels, not controls: the network is read from the number. */}
                      <ul className="mt-2.5 flex flex-wrap gap-1.5">
                        {MOMO_METHODS.map(({ label, dot }) => (
                          <li
                            key={label}
                            className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-gray-600 ring-1 ring-gray-200"
                          >
                            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dot)} aria-hidden="true" />
                            {label}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    /*
                      No prompt can settle this basket (it is not in RWF), so the
                      whole choice is IremboPay's sheet. That sheet already offers
                      every method it accepts; a picker of our own in front of it
                      could only ever be a staler copy. So we show what is
                      accepted and hand the choice over.
                    */
                    <>
                      <div>
                        <p className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">
                          {t('cart.paymentMethod')}
                        </p>
                        <div className="rounded-xl border border-gray-200 bg-gradient-to-b from-white to-gray-50/60 p-4">
                          {/* Labels, not controls — the gateway owns the choice, so
                              these deliberately have no hover or pressed state. */}
                          <ul className="flex flex-wrap gap-1.5">
                            {acceptedMethodsFor(currency).map(({ label, dot }) => (
                              <li
                                key={label}
                                className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-gray-600 ring-1 ring-gray-200"
                              >
                                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dot)} aria-hidden="true" />
                                {label}
                              </li>
                            ))}
                          </ul>
                          <p className="mt-3 text-[12px] leading-relaxed text-gray-500">
                            Choose how to pay on the next screen. Your whole basket is settled by
                            a single secure payment.
                          </p>
                        </div>
                      </div>

                      <div>
                        <p className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-gray-400">
                          Mobile number <span className="normal-case tracking-normal font-medium text-gray-300">— optional</span>
                        </p>
                        <PhoneInput
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          hint="For your receipt. You can also enter it on the payment screen."
                        />
                      </div>

                      {recap}
                    </>
                  )}

                  {/* Error */}
                  {(error || phase === 'failed') && (
                    <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                      <p className="text-[12.5px] text-red-600">{error || t('cart.error')}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          {!empty && phase !== 'waiting' && phase !== 'timeout' && !cardInvoice && (
            <div className="border-t border-gray-100 bg-white px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="mb-3 flex items-baseline justify-between">
                <span className="text-[13px] font-medium text-gray-500">
                  {t('cart.total')} {recurring && <span className="text-gray-400">{t('cart.perMonth')}</span>}
                </span>
                <span className="text-2xl font-bold tabular-nums text-gray-900">{money(currency, total)}</span>
              </div>
              <button
                type="button"
                onClick={payingInSheet ? payAnotherWay : initiatePayment}
                disabled={submitting || cardBusy || total <= 0}
                className="group flex w-full items-center justify-center gap-2 rounded-xl bg-rmc-green px-6 py-3.5 text-sm font-bold text-white shadow-md shadow-rmc-green/25 transition-all duration-200 hover:bg-rmc-green-dark hover:shadow-lg hover:shadow-rmc-green/30 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
              >
                {submitting || cardBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('cart.processing')}
                  </>
                ) : (
                  <>
                    {/* The sheet-only button names no channel: the payer picks it there. */}
                    {t(!momoOffered ? 'cart.pay' : payingInSheet ? 'cart.payCard' : 'cart.payMomo', {
                      amount: money(currency, total),
                    })}
                    <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5 rtl:rotate-180" />
                  </>
                )}
              </button>
              <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-gray-400">
                <Lock className="h-3 w-3" />
                {t('cart.secure')}
              </p>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
