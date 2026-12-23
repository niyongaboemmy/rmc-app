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

const reset = () => {
  counts = {};
  unread = 0;
  granted = 'all';
  pathname = '/en/admin';
  window.localStorage.clear();
};

/** The headings in the order they are listed, and the top-level entries under each. */
const menu = () =>
  screen
    .getAllByRole('button', { name: /^sidebar\.group\./ })
    .map((heading) => {
      const list = document.getElementById(heading.getAttribute('aria-controls') as string) as HTMLElement;
      const entries = Array.from(list.children).map(
        (li) => (li.querySelector(':scope > a, :scope > button') as HTMLElement).textContent as string,
      );
      return [heading.textContent, entries] as const;
    });

describe('AdminSidebar groups', () => {
  beforeEach(reset);

  it('lists every page under the heading for its kind of work', () => {
    renderSidebar();
    expect(menu()).toEqual([
      ['sidebar.group.overview', ['sidebar.dashboard', 'sidebar.reports']],
      ['sidebar.group.services', ['sidebar.members', 'sidebar.marriage', 'sidebar.goodConduct', 'sidebar.hajj', 'sidebar.funeral']],
      ['sidebar.group.opportunities', ['sidebar.tenders', 'sidebar.jobs', 'sidebar.scholarship']],
      ['sidebar.group.finance', ['sidebar.finance', 'sidebar.projects']],
      ['sidebar.group.community', ['sidebar.mosques', 'sidebar.schools', 'sidebar.prayer']],
      ['sidebar.group.communication', ['sidebar.inbox', 'sidebar.subscribers']],
      ['sidebar.group.content', ['sidebar.dawah', 'sidebar.content', 'sidebar.drive']],
      ['sidebar.group.system', ['sidebar.users', 'sidebar.roles', 'sidebar.settings']],
    ]);
  });

  it('shows a member of staff only the headings they have something under', () => {
    granted = [Permission.MARRIAGE_VIEW, Permission.CONTACT_MESSAGES_VIEW];
    renderSidebar();
    expect(menu()).toEqual([
      ['sidebar.group.overview', ['sidebar.dashboard']],
      ['sidebar.group.services', ['sidebar.marriage']],
      ['sidebar.group.communication', ['sidebar.inbox']],
    ]);
  });

  it('folds a group away, keeps counting what is waiting in it, and remembers the choice', () => {
    counts = { members: 4, hajj: 1, tenders: 7 };
    unread = 9;
    const { unmount } = renderSidebar();

    const services = screen.getByRole('button', { name: /^sidebar\.group\.services/ });
    expect(services).toHaveAttribute('aria-expanded', 'true');
    // Open, the rows carry their own tags: none on the heading.
    expect(within(services).queryByText(/pending/)).not.toBeInTheDocument();

    fireEvent.click(services);
    expect(services).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(services.getAttribute('aria-controls') as string)).toHaveClass('hidden');
    // Members and hajj together — not the tenders, which sit under another heading.
    expect(within(services).getByText('5 pending')).toBeInTheDocument();

    const communication = screen.getByRole('button', { name: /^sidebar\.group\.communication/ });
    fireEvent.click(communication);
    expect(within(communication).getByText('9')).toBeInTheDocument();

    unmount();
    renderSidebar();
    expect(screen.getByRole('button', { name: /^sidebar\.group\.services/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /^sidebar\.group\.finance/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('unfolds the group of the page being viewed', () => {
    window.localStorage.setItem('rmc_admin_nav_folded', JSON.stringify(['services', 'system']));
    pathname = '/en/admin/marriage';
    renderSidebar();
    expect(screen.getByRole('button', { name: /^sidebar\.group\.services/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /^sidebar\.group\.system/ })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('AdminSidebar pending tags', () => {
  beforeEach(reset);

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

    const parent = screen.getByRole('button', { name: /^sidebar\.tenders/ });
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
    const parent = screen.getByRole('button', { name: /^sidebar\.tenders/ });
    expect(within(parent).queryByText(/pending/)).not.toBeInTheDocument();
  });
});
