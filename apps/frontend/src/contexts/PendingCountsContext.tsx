'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { adminOverviewApi, type PendingCounts } from '@/lib/adminOverviewApi';

interface PendingCountsValue {
  /** Items waiting for staff, per section the signed-in user can open. */
  counts: PendingCounts;
  /**
   * False until the server has answered once. Until then "no count" means
   * "unknown", and nothing may claim the queues are empty.
   */
  ready: boolean;
  /** Re-fetch now — e.g. right after approving something. */
  refresh: () => void;
}

const PendingCountsContext = createContext<PendingCountsValue>({
  counts: {},
  ready: false,
  refresh: () => {},
});

const POLL_MS = 60_000;

/**
 * The numbers behind the "pending" tags in the admin sidebar and dashboard.
 *
 * One request covers every section; the server leaves out the ones this user
 * may not open, so nothing here needs to know about permissions.
 */
export function PendingCountsProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { isAuthenticated } = useAuth();
  const [counts, setCounts] = useState<PendingCounts>({});
  const [ready, setReady] = useState(false);

  const refresh = useCallback(() => {
    if (!isAuthenticated) return;
    adminOverviewApi
      .pending()
      .then((next) => {
        setCounts(next);
        setReady(true);
      })
      // Keep the last known numbers: a failed poll is not "nothing pending".
      .catch(() => {});
  }, [isAuthenticated]);

  // Fetch on entry and on every navigation — acting on an item usually means
  // moving between pages, so the tags follow the work — and poll in between.
  // A tab nobody is looking at does not poll; it catches up when it is shown.
  useEffect(() => {
    if (!isAuthenticated) return;
    refresh();
    const whenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const id = setInterval(whenVisible, POLL_MS);
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [isAuthenticated, pathname, refresh]);

  return (
    <PendingCountsContext.Provider value={{ counts, ready, refresh }}>
      {children}
    </PendingCountsContext.Provider>
  );
}

export const usePendingCounts = () => useContext(PendingCountsContext);
