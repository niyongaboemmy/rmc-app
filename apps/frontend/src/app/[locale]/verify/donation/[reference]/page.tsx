'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  BadgeCheck,
  Banknote,
  Calendar,
  Gift,
  Hash,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  WifiOff,
} from 'lucide-react';
import { donationsApi, type ReceiptVerification } from '@/lib/donationsApi';
import { money } from '@/components/donate/donateData';

type State =
  | { phase: 'checking' }
  | { phase: 'valid'; receipt: ReceiptVerification }
  | { phase: 'notFound' }
  // Kept apart from `notFound`: a failed request says nothing about the receipt.
  | { phase: 'error' };

/**
 * Where the QR code on a donation receipt leads.
 *
 * It shows what the back office holds for that receipt number — the amount and
 * the date — for the reader to compare with the paper in their hand. Nothing
 * about the donor: anyone the receipt is shown to can open this page.
 */
export default function DonationReceiptVerifyPage() {
  const t = useTranslations('donate.verify');
  const params = useParams<{ locale: string; reference: string }>();
  const locale = params.locale;
  // Next hands the segment over still percent-encoded.
  const reference = safeDecode(params.reference ?? '');
  const [state, setState] = useState<State>({ phase: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ phase: 'checking' });
    donationsApi
      .verifyReceipt(reference)
      .then((receipt) => {
        if (!cancelled) setState(receipt ? { phase: 'valid', receipt } : { phase: 'notFound' });
      })
      .catch(() => {
        if (!cancelled) setState({ phase: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [reference, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <Link href={`/${locale}`} className="text-sm text-gray-500 transition-colors hover:text-gray-700">
            {t('brandLink')}
          </Link>
        </div>

        {state.phase === 'checking' && (
          <div
            role="status"
            className="flex flex-col items-center gap-3 rounded-2xl border border-gray-100 bg-white p-10 shadow-sm"
          >
            <Loader2 className="h-8 w-8 animate-spin text-rmc-green" />
            <p className="text-sm text-gray-500">{t('checking')}</p>
          </div>
        )}

        {state.phase === 'notFound' && (
          <div className="space-y-3 rounded-2xl border-2 border-red-200 bg-white p-8 text-center shadow-sm">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-100">
              <ShieldX className="h-7 w-7 text-red-500" />
            </div>
            <h1 className="text-lg font-bold text-gray-900">{t('notFoundTitle')}</h1>
            <p className="break-words text-sm leading-relaxed text-gray-500">
              {t('notFoundText', { number: reference })}
            </p>
          </div>
        )}

        {state.phase === 'error' && (
          <div className="space-y-3 rounded-2xl border-2 border-amber-200 bg-white p-8 text-center shadow-sm">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
              <WifiOff className="h-7 w-7 text-amber-600" />
            </div>
            <h1 className="text-lg font-bold text-gray-900">{t('errorTitle')}</h1>
            <p className="text-sm leading-relaxed text-gray-500">{t('errorText')}</p>
            <button
              type="button"
              onClick={retry}
              className="inline-flex items-center gap-2 rounded-xl bg-rmc-green px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-rmc-green-dark"
            >
              <RefreshCw className="h-4 w-4" />
              {t('retry')}
            </button>
          </div>
        )}

        {state.phase === 'valid' && (
          <div className="overflow-hidden rounded-2xl border-2 border-green-200 bg-white shadow-sm">
            <div className="bg-gradient-to-br from-rmc-green to-rmc-green-dark p-6 text-center text-white">
              <ShieldCheck className="mx-auto mb-2 h-10 w-10" />
              <h1 className="text-lg font-bold">{t('validTitle')}</h1>
              <p className="mt-1 text-sm text-white/85">{t('validText')}</p>
            </div>
            <div className="space-y-4 p-6">
              <Row
                icon={<Hash className="h-4 w-4" />}
                label={t('receiptNo')}
                value={<span className="break-all font-mono">{state.receipt.reference}</span>}
              />
              <Row
                icon={<Banknote className="h-4 w-4" />}
                label={t('amount')}
                value={money(state.receipt.currency, state.receipt.total)}
              />
              <Row
                icon={<Calendar className="h-4 w-4" />}
                label={t('date')}
                // The same style the receipt prints its date in, whatever the
                // language — the two are meant to be read side by side.
                value={new Date(state.receipt.paidAt).toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              />
              {state.receipt.gifts > 1 && (
                <Row icon={<Gift className="h-4 w-4" />} label={t('gifts')} value={String(state.receipt.gifts)} />
              )}
              <Row
                icon={<BadgeCheck className="h-4 w-4" />}
                label={t('status')}
                value={
                  <span className="inline-flex rounded-full bg-rmc-green px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                    {t('paid')}
                  </span>
                }
              />
              <p className="border-t border-gray-100 pt-4 text-xs leading-relaxed text-gray-500">{t('compare')}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 text-gray-400">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs text-gray-400">{label}</p>
        <div className="text-sm font-semibold text-gray-900">{value}</div>
      </div>
    </div>
  );
}
