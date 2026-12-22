'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ExternalLink, EyeOff, Loader2, Pencil, Plus, RotateCcw, Search, ThumbsDown, ThumbsUp, Trash2,
} from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Permission } from '@/lib/permissions';
import { ToastProvider, useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/Modal';
import { Pagination } from '@/components/ui/Pagination';
import { EntryEditor } from '@/components/dawah/EntryEditor';
import { DateRangeFilter } from '@/components/admin/DateRangeFilter';
import { useDateRange } from '@/hooks/useDateRange';
import type { DateRange } from '@/lib/dateRange';
import {
  dawahApi, serverMessage,
  type AdminQuestion, type QuestionStatus,
} from '@/lib/dawahApi';

/**
 * Matches the backend's own default. The page used to ask for 50 — the cap —
 * and render whatever came back with no pager and no count, so past 50 entries
 * an admin was shown a truncated library with nothing to say so.
 */
const PAGE_SIZE = 20;

const STATUSES: (QuestionStatus | '')[] = ['', 'published', 'pending', 'rejected', 'hidden'];

const STATUS_STYLE: Record<string, string> = {
  published: 'bg-green-100 text-green-700',
  pending: 'bg-amber-100 text-amber-700',
  rejected: 'bg-gray-100 text-gray-500',
  hidden: 'bg-orange-100 text-orange-700',
  deleted: 'bg-red-100 text-red-700',
};

/**
 * The Q&A library — every entry, in every status.
 *
 * Gated on DISCUSSIONS_VERIFY: the authority to speak for RMC on a point of religion. That
 * permission used to mean "bless a member's answer"; it now means "write the answer", which
 * is the same authority pointed at the thing that actually reaches a reader. A content
 * admin who uploads PDFs still has no business here.
 *
 * Withdrawing a published entry is a DIFFERENT permission (DISCUSSIONS_MODERATE), enforced
 * by the backend — RMC may put authoring and withdrawal in different hands.
 */
export default function AdminDiscussionsPage() {
  return (
    <ProtectedRoute permissions={[Permission.DISCUSSIONS_VERIFY]}>
      <ToastProvider>
        <EntryLibrary />
      </ToastProvider>
    </ProtectedRoute>
  );
}

function EntryLibrary() {
  const { locale } = useParams<{ locale: string }>();
  const t = useTranslations('dawah');
  const tCommon = useTranslations('common');
  const { success, error: toastError } = useToast();

  const [items, setItems] = useState<AdminQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<QuestionStatus | ''>('');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  // By the day an entry was created; the server does the cutting.
  const { range, setRange, params } = useDateRange();

  /** null = closed; '' = composing a new entry; an id = editing that one. */
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminQuestion | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await dawahApi.admin.discussions.entries({
        status: status || undefined,
        search: search || undefined,
        ...params,
        page,
        limit: PAGE_SIZE,
      });
      setItems(result.items);
      setTotal(result.total);
    } catch {
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [status, search, params, page]);

  useEffect(() => {
    load();
  }, [load]);

  // One request per pause, not per keystroke.
  useEffect(() => {
    const id = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  // Narrowing the list has to return to the first page. Staying on page 3 while
  // the result set shrinks to one page asks the server for a page that no longer
  // exists, and the library comes back empty for no visible reason.
  useEffect(() => {
    setPage(1);
  }, [status, search, params]);

  // Range and page change together, so a new range costs one request rather than
  // one for the old page and then another for the first.
  const changeRange = (next: DateRange) => {
    setPage(1);
    setRange(next);
  };

  const act = async (entry: AdminQuestion, action: 'hide' | 'restore' | 'delete') => {
    setBusyId(entry.id);
    try {
      await dawahApi.admin.discussions.moderate(entry.id, action);
      success(t('discussions.admin.acted'));
      setConfirmDelete(null);
      await load();
    } catch (err) {
      toastError(serverMessage(err) ?? t('discussions.admin.actError'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-gray-900">{t('discussions.admin.title')}</h1>
          <p className="mt-1 text-sm text-gray-500">{t('discussions.admin.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/${locale}/admin/dawah/discussions/submissions`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-600 transition-colors hover:border-rmc-green hover:text-rmc-green"
          >
            {t('discussions.admin.submissionsLink')}
          </Link>
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setEditing('')}>
            {t('discussions.admin.newEntry')}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t('discussions.admin.searchPlaceholder')}
            className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-rmc-green"
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-gray-200 p-1">
          {STATUSES.map((s) => (
            <button
              key={s || 'all'}
              type="button"
              onClick={() => setStatus(s)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                status === s ? 'bg-rmc-green text-white' : 'text-gray-500 hover:bg-gray-50'
              }`}
            >
              {t(`discussions.admin.status.${s || 'all'}`)}
            </button>
          ))}
        </div>
        <DateRangeFilter value={range} onChange={changeRange} align="end" className="ms-auto" />
      </div>

      {/* What the filters actually matched. The pager alone says how many PAGES
          there are, which is not the same question. Reuses the public page's
          pluralised key rather than adding a third wording of "N questions". */}
      {!loading && total > 0 && (
        <p className="text-xs text-gray-400">{t('discussions.count', { count: total })}</p>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-rmc-green" />
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-200 py-16 text-center text-sm text-gray-400">
          {t('discussions.admin.empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-white px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {/* First in the row: it is how somebody names this entry to a
                      colleague, so it should be the first thing found when scanning. */}
                  <span className="text-[11px] font-semibold tabular-nums text-gray-400">
                    #{entry.entryNumber}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      STATUS_STYLE[entry.status] ?? 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {t(`discussions.admin.status.${entry.status}`)}
                  </span>
                  {entry.category && (
                    <span className="text-[11px] text-gray-400">{entry.category.nameEn}</span>
                  )}
                  {/* Only once somebody has rated. A "0 / 0" on every unrated entry is
                      noise that makes the rows with real signal harder to pick out. */}
                  {entry.rating.helpful + entry.rating.notHelpful > 0 && (
                    <span
                      className="inline-flex items-center gap-2 text-[11px] text-gray-400"
                      title={t('discussions.admin.ratingHint')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <ThumbsUp className="h-3 w-3" aria-hidden />
                        {entry.rating.helpful}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ThumbsDown className="h-3 w-3" aria-hidden />
                        {entry.rating.notHelpful}
                      </span>
                    </span>
                  )}
                </div>
                <p className="mt-1 truncate text-sm font-medium text-gray-900">{entry.title}</p>
                {entry.answeredBy && (
                  <p className="mt-0.5 truncate text-xs text-gray-400">
                    {t('discussions.admin.answeredBy', { name: entry.answeredBy })}
                  </p>
                )}
              </div>

              {entry.status === 'published' && (
                <Link
                  href={`/${locale}/dawah/discussions/${entry.slug}`}
                  target="_blank"
                  className="text-gray-400 transition-colors hover:text-rmc-green"
                  aria-label={t('discussions.admin.view')}
                  title={t('discussions.admin.view')}
                >
                  <ExternalLink className="h-4 w-4" />
                </Link>
              )}

              <Button
                size="xs"
                variant="outline"
                leftIcon={<Pencil className="h-3.5 w-3.5" />}
                onClick={() => setEditing(entry.id)}
              >
                {t('discussions.admin.edit')}
              </Button>

              {entry.status === 'published' ? (
                <Button
                  size="xs"
                  variant="ghost"
                  isLoading={busyId === entry.id}
                  leftIcon={<EyeOff className="h-3.5 w-3.5" />}
                  onClick={() => act(entry, 'hide')}
                >
                  {t('discussions.admin.hide')}
                </Button>
              ) : entry.status === 'hidden' ? (
                <Button
                  size="xs"
                  variant="ghost"
                  isLoading={busyId === entry.id}
                  leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() => act(entry, 'restore')}
                >
                  {t('discussions.admin.restore')}
                </Button>
              ) : null}

              <button
                type="button"
                onClick={() => setConfirmDelete(entry)}
                className="text-gray-400 transition-colors hover:text-red-600"
                aria-label={t('discussions.admin.delete')}
                title={t('discussions.admin.delete')}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {!loading && total > 0 && (
        <Pagination
          className="mt-6"
          page={page}
          pages={Math.ceil(total / PAGE_SIZE)}
          onChange={setPage}
          labels={{
            previous: tCommon('pagination.previous'),
            next: tCommon('pagination.next'),
            nav: tCommon('pagination.nav'),
          }}
        />
      )}

      {editing !== null && (
        <EntryEditor
          entryId={editing || null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      <ConfirmModal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (confirmDelete) await act(confirmDelete, 'delete');
        }}
        title={t('discussions.admin.deleteConfirmTitle')}
        message={t('discussions.admin.deleteConfirmBody')}
        confirmLabel={t('discussions.admin.delete')}
        variant="danger"
        isLoading={busyId === confirmDelete?.id}
      />
    </div>
  );
}
