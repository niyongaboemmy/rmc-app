'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  rangeFromSearch,
  rangeParams,
  withRangeInSearch,
  type DateRange,
  type DateRangePreset,
} from '@/lib/dateRange';

interface Options {
  /** What the page shows before anyone touches the filter. Lists default to all time. */
  defaultPreset?: DateRangePreset;
}

/**
 * The date range an admin page is filtered to, kept in the address bar.
 *
 * In the URL so that a filtered view can be linked to (the dashboard's cards
 * open each list on the range the dashboard is showing), survives a reload, and
 * comes back with the browser's Back button.
 *
 * Reads `window.location` directly rather than `useSearchParams`: every admin
 * page is rendered in the browser only (the layout shows a spinner until it has
 * mounted), and `useSearchParams` would force a Suspense boundary onto each of
 * them for nothing.
 */
export function useDateRange({ defaultPreset = 'all' }: Options = {}) {
  const read = useCallback(
    () =>
      rangeFromSearch(typeof window === 'undefined' ? '' : window.location.search, defaultPreset),
    [defaultPreset],
  );

  const [range, setRangeState] = useState<DateRange>(read);

  // Back/forward changes the address without remounting the page.
  useEffect(() => {
    const sync = () => setRangeState(read());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [read]);

  const setRange = useCallback(
    (next: DateRange) => {
      setRangeState(next);
      const search = withRangeInSearch(window.location.search, next, defaultPreset);
      const url = `${window.location.pathname}${search}${window.location.hash}`;
      // Replace, not push: stepping through every filter tried is not what Back is for.
      window.history.replaceState(window.history.state, '', url);
    },
    [defaultPreset],
  );

  /** `{ dateFrom, dateTo }` for the API — stable until the days themselves change. */
  const params = useMemo(
    () => rangeParams(range),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [range.from, range.to],
  );

  return { range, setRange, params };
}
