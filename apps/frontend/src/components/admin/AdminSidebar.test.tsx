import { render, screen, fireEvent, within } from '@testing-library/react';
import { AdminSidebar } from './AdminSidebar';
import { Permission } from '@/lib/permissions';
import type { PendingCounts } from '@/lib/adminOverviewApi';

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, vars?: { count?: number }) =>
    vars?.count !== undefined ? `${vars.count} pending` : key,
}));
let pathname = '/en/admin';
jest.mock('next/navigation', () => ({
  useParams: () => ({ locale: 'en' }),
  usePathname: () => pathname,
}));

let counts: PendingCounts;
let unread: number;
let granted: Permission[] | 'all';
jest.mock('@/contexts/PendingCountsContext', () => ({
  usePendingCounts: () => ({ counts, ready: true, refresh: () => undefined }),
}));
jest.mock('@/contexts/InboxUnreadContext', () => ({
  useInboxUnread: () => ({ unread }),
}));
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { firstName: 'Test', lastName: 'Admin', role: 'admin' },
    hasPermission: (p: Permission) => granted === 'all' || granted.includes(p),
    logout: jest.fn(),
  }),
}));

const renderSidebar = () =>
  render(<AdminSidebar collapsed={false} onToggle={() => undefined} mobileOpen={false} onMobileClose={() => undefined} />);

const link = (label: string) => screen.getByText(label).closest('a') as HTMLAnchorElement;

describe('AdminSidebar pending tags', () => {
  beforeEach(() => {
    counts = {};
    unread = 0;
    granted = 'all';
    pathname = '/en/admin';
  });

  it('tags a section with the number of items waiting on staff', () => {
    counts = { members: 4, hajj: 1 };
    renderSidebar();
    expect(within(link('sidebar.members')).getByText('4 pending')).toBeInTheDocument();
    expect(within(link('sidebar.hajj')).getByText('1 pending')).toBeInTheDocument();
  });

  it('shows no tag on a section with nothing waiting', () => {
    counts = { members: 0 };
    renderSidebar();
    expect(within(link('sidebar.members')).queryByText(/pending/)).not.toBeInTheDocument();
    // …nor on a section that has no queue to begin with.
    expect(within(link('sidebar.mosques')).queryByText(/pending/)).not.toBeInTheDocument();
  });

  it('puts a closed group’s count on the parent, and moves it to the child when opened', () => {
    counts = { tenders: 7 };
    renderSidebar();

    const parent = screen.getByRole('button', { name: /sidebar\.tenders/ });
    expect(within(parent).getByText('7 pending')).toBeInTheDocument();
    expect(screen.queryByText('sidebar.tendersApps')).not.toBeInTheDocument();

    fireEvent.click(parent);
    // Once on the row that holds the queue — not twice.
    expect(within(link('sidebar.tendersApps')).getByText('7 pending')).toBeInTheDocument();
    expect(within(parent).queryByText('7 pending')).not.toBeInTheDocument();
    expect(within(link('sidebar.tendersManage')).queryByText(/pending/)).not.toBeInTheDocument();
  });

  it('keeps the inbox’s unread count separate from the pending tags', () => {
    counts = { members: 4 };
    unread = 9;
    renderSidebar();
    const inbox = link('sidebar.inbox');
    expect(within(inbox).getByText('9')).toBeInTheDocument();
    expect(within(inbox).queryByText(/pending/)).not.toBeInTheDocument();
  });

  it('does not count a queue under a group whose applications page the user cannot open', () => {
    // May manage tender listings, may not see applications.
    granted = [Permission.CONTENT_VIEW];
    counts = { tenders: 7 };
    renderSidebar();
    const parent = screen.getByRole('button', { name: /sidebar\.tenders/ });
    expect(within(parent).queryByText(/pending/)).not.toBeInTheDocument();
  });
});
