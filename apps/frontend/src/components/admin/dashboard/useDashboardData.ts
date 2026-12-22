'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  dashboardApi,
  type OverviewLive,
  type OverviewSummary,
  type SystemHealth,
} from '@/lib/adminOverviewApi';
import { resolveRange, type DateRange } from '@/lib/dateRange';

/** Today's figures and the feed: often enough to feel live, far below the API's rate limit. */
const LIVE_MS = 30_000;
/** The period's figures move slowly; this only keeps a page left open honest. */
const SUMMARY_MS = 5 * 60_000;
const HEALTH_MS = 60_000;

export type SummaryStatus = 'loading' | 'ready' | 'refreshing' | 'error';

export interface DashboardData {
  summary: OverviewSummary | null;
  status: SummaryStatus;
  live: OverviewLive | null;
  /** When the live figures last arrived, by this browser's clock. */
  liveAt: number | null;
  /** The last live poll failed: what is shown is the last known state, not now. */
  liveStale: boolean;
  health: SystemHealth | null;
  refresh: () => void;
}

const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/**
 * Everything the dashboard shows, kept current by polling.
 *
 * Two clocks, on purpose: the live figures are about now and ignore the date
 * filter; the summary is about the chosen period and reloads when it changes.
 * A tab nobody is looking at does not poll — it catches up when it is shown.
 */
export function useDashboardData(range: DateRange): DashboardData {
  const [summary, setSummary] = useState<OverviewSummary | null>(null);
  const [status, setStatus] = useState<SummaryStatus>('loading');
  const [live, setLive] = useState<OverviewLive | null>(null);
  const [liveAt, setLiveAt] = useState<number | null>(null);
  const [liveStale, setLiveStale] = useState(false);
  const [health, setHealth] = useState<SystemHealth | null>(null);

  // Only the newest request may answer: a slow reply for a range the
  // administrator has already left must not overwrite the one they are on.
  const latest = useRef(0);
  const { preset, from, to } = range;

  const loadSummary = useCallback(
    async (quiet = false) => {
      const request = ++latest.current;
      // A preset is resolved now, so "Last 30 days" rolls forward at midnight.
      const days = resolveRange({ preset, from, to });
      if (!quiet) setStatus((current) => (current === 'ready' || current === 'refreshing' ? 'refreshing' : 'loading'));
      try {
        const next = await dashboardApi.summary({
          ...(days.from ? { from: days.from } : {}),
          ...(days.to ? { to: days.to } : {}),
        });
        if (request !== latest.current) return;
        setSummary(next);
        setStatus('ready');
      } catch {
        if (request !== latest.current) return;
        // A background refresh that fails keeps what is on screen; a load the
        // administrator asked for must not leave another period's figures up.
        if (quiet) return;
        setSummary(null);
        setStatus('error');
      }
    },
    [preset, from, to],
  );

  const loadLive = useCallback(async () => {
    try {
      const next = await dashboardApi.live();
      setLive(next);
      setLiveAt(Date.now());
      setLiveStale(false);
    } catch {
      setLiveStale(true);
    }
  }, []);

  const loadHealth = useCallback(async () => {
    setHealth(await dashboardApi.health());
  }, []);

  useEffect(() => {
    void loadSummary();
    const id = setInterval(() => {
      if (isVisible()) void loadSummary(true);
    }, SUMMARY_MS);
    return () => clearInterval(id);
  }, [loadSummary]);

  useEffect(() => {
    void loadLive();
    void loadHealth();
    const liveId = setInterval(() => {
      if (isVisible()) void loadLive();
    }, LIVE_MS);
    const healthId = setInterval(() => {
      if (isVisible()) void loadHealth();
    }, HEALTH_MS);
    const onVisible = () => {
      if (!isVisible()) return;
      void loadLive();
      void loadHealth();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(liveId);
      clearInterval(healthId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadLive, loadHealth]);

  const refresh = useCallback(() => {
    void loadSummary();
    void loadLive();
    void loadHealth();
  }, [loadSummary, loadLive, loadHealth]);

  return { summary, status, live, liveAt, liveStale, health, refresh };
}
