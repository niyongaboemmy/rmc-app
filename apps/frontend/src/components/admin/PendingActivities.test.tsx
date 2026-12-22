import { render, screen, within } from '@testing-library/react';
import { PendingActivities } from './PendingActivities';
import type { PendingCounts } from '@/lib/adminOverviewApi';

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, vars?: { count?: number }) =>
    vars?.count !== undefined ? `${key}:${vars.count}` : key,
}));
jest.mock('next/navigation', () => ({ useParams: () => ({ locale: 'en' }) }));

let pending: { counts: PendingCounts; ready: boolean };
let unread: number;
let canReadInbox: boolean;
jest.mock('@/contexts/PendingCountsContext', () => ({
  usePendingCounts: () => ({ ...pending, refresh: () => undefined }),
}));
jest.mock('@/contexts/InboxUnreadContext', () => ({
  useInboxUnread: () => ({ unread }),
}));
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => canReadInbox }),
}));

const row = (label: string) => screen.getByText(label).closest('a') as HTMLAnchorElement;

describe('PendingActivities', () => {
  beforeEach(() => {
    pending = { counts: {}, ready: true };
    unread = 0;
    canReadInbox = false;
  });

  it('lists each section with work waiting, tagged with its count and linked to its queue', () => {
    pending.counts = { members: 3, tenders: 12, marriage: 0 };
    render(<PendingActivities />);

    const members = row('dashboard.pending.sections.members');
    expect(members).toHaveAttribute('href', '/en/admin/members');
    expect(within(members).getByText('3')).toBeInTheDocument();

    const tenders = row('dashboard.pending.sections.tenders');
    expect(tenders).toHaveAttribute('href', '/en/admin/tenders/applications');
    expect(within(tenders).getByText('12')).toBeInTheDocument();

    // The header tag is the total still to decide.
    expect(screen.getByText('sidebar.pendingTag:15')).toBeInTheDocument();
  });

  it('leaves out sections with nothing waiting and sections the user cannot open', () => {
    // marriage: open to this user, but empty. hajj: not in the answer at all.
    pending.counts = { members: 3, marriage: 0 };
    render(<PendingActivities />);
    expect(screen.queryByText('dashboard.pending.sections.marriage')).not.toBeInTheDocument();
    expect(screen.queryByText('dashboard.pending.sections.hajj')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('shows unread inbox messages as their own row, outside the pending total', () => {
    pending.counts = { members: 2 };
    unread = 5;
    canReadInbox = true;
    render(<PendingActivities />);
    const inbox = row('dashboard.pending.sections.inbox');
    expect(inbox).toHaveAttribute('href', '/en/admin/inbox');
    expect(within(inbox).getByText('5')).toBeInTheDocument();
    expect(screen.getByText('sidebar.pendingTag:2')).toBeInTheDocument();
  });

  it('says so when every queue the user can open is empty', () => {
    pending.counts = { members: 0, marriage: 0 };
    render(<PendingActivities />);
    expect(screen.getByText('dashboard.pending.empty')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('claims nothing before the server has answered', () => {
    // An older backend without the endpoint never becomes ready; "all caught
    // up" there would be a statement about queues nobody counted.
    pending = { counts: {}, ready: false };
    const { container } = render(<PendingActivities />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a user whose role has no queue at all', () => {
    pending.counts = {};
    const { container } = render(<PendingActivities />);
    expect(container).toBeEmptyDOMElement();
  });
});
