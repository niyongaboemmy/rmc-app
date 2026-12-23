import { PENDING_SECTIONS, type OverviewSummary, type PendingSection, type ServiceSummary } from '@/lib/adminOverviewApi';
import { sumSeries } from '@/components/admin/charts/chartTheme';
import { sumOutcomes } from '@/components/admin/charts/OutcomeBar';

export interface RequestTotals {
  /** The services this user can open, in the order the rest of the admin lists them. */
  services: Array<{ key: PendingSection; service: ServiceSummary }>;
  received: number;
  previous: number;
  series: number[];
  outcomes: ReturnType<typeof sumOutcomes>;
  /** Approved or rejected: the requests nobody is still working on. */
  decided: number;
}

/** Every service's requests for the period, added up — the band and the charts read the same sums. */
export function requestTotals(summary: OverviewSummary): RequestTotals {
  const services = PENDING_SECTIONS.flatMap((key) => {
    const service = summary.services[key];
    return service ? [{ key, service }] : [];
  });
  const outcomes = sumOutcomes(services.map(({ service }) => service.outcomes));
  return {
    services,
    received: services.reduce((sum, { service }) => sum + service.received, 0),
    previous: services.reduce((sum, { service }) => sum + service.previous, 0),
    series: sumSeries(services.map(({ service }) => service.series), summary.range.buckets.length),
    outcomes,
    decided: outcomes.approved + outcomes.rejected,
  };
}
