'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Heart,
  Home,
  RotateCcw,
  Loader2,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { donationsApi } from '@/lib/donationsApi';
import { ContentKeys, CONTACT_DEFAULT, pick } from '@/lib/content-api';
import { usePreviewableContent } from '@/lib/content/preview-store';
import { money, type CartItem, HERO_IMG } from './donateData';

export interface DonationSummary {
  /** The payment's transaction id — what the back office looks a gift up by. */
  reference: string;
  /** The payment provider's invoice number, when one was issued. */
  invoiceNumber?: string;
  /**
   * True when `reference` is a payment the back office holds, so the public
   * check can find it. Only then does the receipt carry a QR code: one that
   * opens "receipt not found" would make a genuine receipt look forged.
   */
  verifiable?: boolean;
  dateStr: string;
  items: CartItem[];
  currency: string;
  total: number;
  recurring: boolean;
  methodName: string;
  niyyahLabel: string;
  /** Left unset for an anonymous gift, so the receipt carries no identity. */
  donorName?: string;
  donorPhone?: string;
  donorEmail?: string;
  /** Donations awaiting payment-gateway confirmation (empty when already paid). */
  pendingPaymentIds: string[];
}

export function SuccessState({
  locale,
  summary,
  onReset,
}: {
  locale: string;
  summary: DonationSummary;
  onReset: () => void;
}) {
  const t = useTranslations('donate');
  const { reference, dateStr, items, currency, total, recurring, methodName, niyyahLabel, pendingPaymentIds } =
    summary;
  const [dua, setDua] = useState('');
  // The letterhead's contact line is the one the office maintains in the CMS.
  const contact = usePreviewableContent(ContentKeys.contact, CONTACT_DEFAULT);
  const [receipt, setReceipt] = useState<'idle' | 'building' | 'error'>('idle');

  const [paymentStatus, setPaymentStatus] = useState<'pending' | 'completed' | 'failed' | null>(
    pendingPaymentIds.length ? 'pending' : null,
  );
  useEffect(() => {
    if (!pendingPaymentIds.length) return;
    let cancelled = false;
    let remaining = [...pendingPaymentIds];
    let sawFailure = false;
    let attempts = 0;
    const MAX_ATTEMPTS = 15;

    const tick = async () => {
      attempts += 1;
      const results = await Promise.all(
        remaining.map((id) => donationsApi.checkStatus(id).catch(() => null)),
      );
      if (cancelled) return;
      const next: string[] = [];
      results.forEach((d, i) => {
        if (!d || d.status === 'pending') next.push(remaining[i]);
        else if (d.status === 'failed' || d.status === 'refunded') sawFailure = true;
      });
      remaining = next;
      if (remaining.length === 0) {
        setPaymentStatus(sawFailure ? 'failed' : 'completed');
        clearInterval(timer);
      } else if (attempts >= MAX_ATTEMPTS) {
        clearInterval(timer);
      }
    };

    const timer = setInterval(tick, 4000);
    tick();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pendingPaymentIds]);

  // A receipt says the money arrived, so it exists only once the payment is
  // confirmed: not while a phone prompt is still unanswered, never after a failure.
  const paymentConfirmed = paymentStatus === null || paymentStatus === 'completed';

  const downloadReceipt = async () => {
    if (receipt === 'building' || !paymentConfirmed) return;
    setReceipt('building');
    try {
      // pdf-lib is large and most visitors never reach this button.
      const { buildDonationReceiptBlob, donationReceiptFileName } = await import('@/lib/donationReceipt');
      const logoPng = await fetch('/logo.png')
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => (buf ? new Uint8Array(buf) : undefined))
        .catch(() => undefined);

      const blob = await buildDonationReceiptBlob({
        reference,
        invoiceNumber: summary.invoiceNumber,
        dateStr,
        methodName,
        recurring,
        total,
        lines: items.map((it) => ({ label: it.label, category: it.categoryTitle, amount: it.amount })),
        formatAmount: (n) => money(currency, n),
        donor: { name: summary.donorName, phone: summary.donorPhone, email: summary.donorEmail },
        org: {
          name: t('receipt.org'),
          address: pick(contact.address, locale),
          phone: contact.phone,
          email: contact.email,
          website: 'rwandamuslim.org',
        },
        labels: {
          title: t('receipt.title'),
          official: t('receipt.official'),
          receivedFrom: t('receipt.receivedFrom'),
          anonymous: t('cart.anonName'),
          receiptNo: t('receipt.receiptNo'),
          date: t('receipt.date'),
          method: t('receipt.method'),
          invoice: t('receipt.invoice'),
          status: t('receipt.status'),
          paid: t('receipt.paid'),
          intention: t('receipt.intention', { niyyah: niyyahLabel }),
          monthlyRecurring: t('receipt.monthlyRecurring'),
          fund: t('receipt.fund'),
          amount: t('receipt.amount'),
          totalPaid: `${t('receipt.totalPaid')}${recurring ? t('receipt.perMonth') : ''}`,
          thanks: t('receipt.foot1'),
          statement: t('receipt.foot2'),
          generated: t('receipt.generated'),
          scanToVerify: t('receipt.scanToVerify'),
          verifyHint: t('receipt.verifyHint'),
        },
        logoPng,
        // Opens in the language the donor gave in; whoever scans it can switch.
        verifyUrl: summary.verifiable
          ? `${window.location.origin}/${locale}/verify/donation/${encodeURIComponent(reference)}`
          : undefined,
      });

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = donationReceiptFileName(reference);
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Revoking at once cancels the download in Safari.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setReceipt('idle');
    } catch {
      setReceipt('error');
    }
  };

  return (
    <>
      {/* ── Hero ── */}
      <section className="relative flex min-h-[52vh] items-center overflow-hidden bg-rmc-green-deep">
        <Image
          src={HERO_IMG}
          alt=""
          fill
          priority
          className="object-cover object-center"
          sizes="100vw"
        />
        <div className="absolute inset-0 bg-black/55" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/35" />
        <div className="absolute inset-0 pattern-islamic opacity-30" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-rmc-gold/50 to-transparent" />

        <div className="relative z-10 mx-auto w-full max-w-3xl px-6 pt-32 pb-16 text-center sm:px-8">
          <div className="animate-fade-up">
            {/* Animated check badge */}
            <span className="mx-auto mb-5 flex h-16 w-16 animate-scale-in items-center justify-center rounded-full bg-white/10 ring-1 ring-white/20 backdrop-blur-sm">
              <CheckCircle2 className="h-8 w-8 text-rmc-gold-light" />
            </span>

            <p className="mb-2 font-arabic text-2xl text-rmc-gold-light drop-shadow" dir="rtl">
              جَزَاكَ اللَّهُ خَيْرًا
            </p>
            <h1 className="text-3xl font-bold leading-tight text-white drop-shadow-lg md:text-4xl">
              {t('success.thankYou')}
            </h1>
            <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-white/70 md:text-base">
              Your gift of{' '}
              <span className="font-bold text-white">{money(currency, total)}</span>
              {recurring && <span className="font-bold text-white">/month</span>}
              {' '}has been received.{' '}
              May Allah accept it and multiply it for you.
            </p>
          </div>
        </div>
      </section>

      {/* ── Content ── */}
      <section className="relative bg-gray-50 py-14">
        <div className="pointer-events-none absolute inset-0 pattern-light opacity-60" />
        <div className="relative mx-auto max-w-xl px-4 sm:px-6">
          <div className="animate-fade-up rounded-lg border border-gray-100 bg-white p-8 shadow-sm ring-1 ring-black/5">

            {/* Payment status banners */}
            {paymentStatus === 'pending' && (
              <div className="mb-6 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left rtl:text-right">
                <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-amber-900">{t('payment.pendingTitle')}</p>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-amber-700">{t('payment.pendingHint')}</p>
                  <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-amber-600">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t('payment.checking')}
                  </p>
                </div>
              </div>
            )}
            {paymentStatus === 'failed' && (
              <div className="mb-6 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-left rtl:text-right">
                <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                <p className="text-[13px] leading-relaxed text-red-600">{t('payment.failed')}</p>
              </div>
            )}
            {paymentStatus === 'completed' && (
              <div className="mb-6 flex items-center gap-2.5 rounded-lg border border-rmc-green/20 bg-rmc-green-light/40 p-4 text-left rtl:text-right">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-rmc-green" />
                <p className="text-[13px] font-semibold text-rmc-green-dark">{t('payment.completed')}</p>
              </div>
            )}

            {/* Du'ā section */}
            <div className="mb-8 rounded-lg border border-rmc-green/15 bg-rmc-green-light/30 p-5">
              <p className="mb-3 flex items-center gap-1.5 text-[13px] font-bold text-rmc-green-dark">
                <Heart className="h-4 w-4" />
                {t('success.duaTitle')}
              </p>
              <textarea
                value={dua}
                onChange={(e) => setDua(e.target.value)}
                rows={3}
                placeholder={t('success.duaPlaceholder')}
                className="w-full resize-none rounded-lg border border-rmc-green/20 bg-white px-3.5 py-2.5 text-[13px] text-gray-800 outline-none transition-colors focus:border-rmc-green focus:ring-1 focus:ring-rmc-green/30"
              />
              {dua.trim() && (
                <p className="mt-2 text-[12px] italic text-rmc-green-dark">{t('success.duaAmin')}</p>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-col gap-3">
              {/* Primary — full width. No receipt is offered for a failed payment. */}
              {paymentStatus !== 'failed' && (
                <button
                  type="button"
                  onClick={() => void downloadReceipt()}
                  disabled={!paymentConfirmed || receipt === 'building'}
                  aria-busy={receipt === 'building'}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-rmc-green px-6 py-3 text-sm font-semibold text-white shadow-md shadow-rmc-green/25 transition-all duration-200 hover:bg-rmc-green-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/50 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none disabled:hover:bg-rmc-green"
                >
                  {receipt === 'building' ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4 shrink-0" />
                  )}
                  {t('success.downloadReceipt')}
                </button>
              )}
              {receipt === 'error' && (
                <p role="alert" className="flex items-start gap-2 text-[12.5px] leading-relaxed text-red-600">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  {t('success.receiptError')}
                </p>
              )}

              {/* Secondary — side by side */}
              <div className="grid grid-cols-2 gap-3">
                <Link
                  href={`/${locale}`}
                  className="flex items-center justify-center gap-2 rounded-lg border border-rmc-green/30 px-4 py-2.5 text-sm font-semibold text-rmc-green transition-all duration-200 hover:bg-rmc-green hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/50"
                >
                  <Home className="h-4 w-4 shrink-0" />
                  {t('success.backHome')}
                </Link>

                <button
                  type="button"
                  onClick={onReset}
                  className="flex items-center justify-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm font-semibold text-gray-600 transition-all duration-200 hover:border-rmc-green/30 hover:bg-rmc-green-light/40 hover:text-rmc-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/50"
                >
                  <RotateCcw className="h-4 w-4 shrink-0" />
                  {t('success.giveAgain')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
