'use client';

import { useState, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import Image from 'next/image';
import { useParams, usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { Permission } from '@/lib/permissions';
import { useInboxUnread } from '@/contexts/InboxUnreadContext';
import { usePendingCounts } from '@/contexts/PendingCountsContext';
import type { PendingSection } from '@/lib/adminOverviewApi';
import {
  LayoutDashboard, Users, Shield, UserCheck, Landmark, Clock, BarChart2, Settings, ChevronLeft, ChevronRight, ChevronDown, LogOut, BookOpen, X, Heart, Wallet, Inbox, GraduationCap, Mail, HardDrive, Moon, Compass, ShieldCheck, Library, BookMarked, Tags, FileText, MessagesSquare, ClipboardCheck, Briefcase, Award, Building2, Gavel,
} from 'lucide-react';

interface NavItem {
  key: string;
  href: string;
  icon: React.ElementType;
  labelKey: string;
  permission?: Permission;
  group: GroupKey;
  /** When present, the item renders as an expandable group instead of a link. */
  children?: NavItem[];
  /**
   * The work queue this page is where staff clear. Its size is shown as a tag
   * beside the label. On a group it goes on the child that holds the queue
   * (the applications list), and the parent sums its children.
   */
  pending?: PendingSection;
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', href: '/admin',             icon: LayoutDashboard, labelKey: 'sidebar.dashboard', group: 'overview'    },
  { key: 'reports',   href: '/admin/reports',      icon: BarChart2,       labelKey: 'sidebar.reports',   group: 'overview', permission: Permission.REPORTS_VIEW      },
  { key: 'members',   href: '/admin/members',      icon: UserCheck,       labelKey: 'sidebar.members',   group: 'services',   permission: Permission.MEMBERS_VIEW,      pending: 'members'     },
  { key: 'marriage',  href: '/admin/marriage',     icon: Heart,           labelKey: 'sidebar.marriage',  group: 'services',   permission: Permission.MARRIAGE_VIEW,     pending: 'marriage'    },
  { key: 'goodConduct', href: '/admin/good-conduct', icon: ShieldCheck,   labelKey: 'sidebar.goodConduct', group: 'services', permission: Permission.GOOD_CONDUCT_VIEW, pending: 'goodConduct' },
  { key: 'hajj',      href: '/admin/hajj',         icon: Compass,         labelKey: 'sidebar.hajj',      group: 'services',   permission: Permission.HAJJ_VIEW,         pending: 'hajj'        },
  { key: 'funeral',   href: '/admin/funeral',      icon: Moon,            labelKey: 'sidebar.funeral',   group: 'services',   permission: Permission.FUNERAL_VIEW,      pending: 'funeral'     },
  // Tenders, Scholarships and Jobs share one shape — the three things an
  // administrator does with each: manage the listings, work the applications,
  // report on them — at /admin/<section>/{manage,applications,reports}. Each
  // child keeps its OWN permission, so a reviewer who may not publish and a
  // finance reader who may not review each land only on pages they can open.
  // The parent points at the applications, where most of the work is.
  { key: 'tenders',   href: '/admin/tenders/applications', icon: Gavel, labelKey: 'sidebar.tenders', group: 'opportunities', permission: Permission.TENDER_VIEW,
    children: [
      { key: 'tendersManage',  href: '/admin/tenders/manage',       icon: FileText,       labelKey: 'sidebar.tendersManage',  group: 'opportunities', permission: Permission.CONTENT_VIEW   },
      { key: 'tendersApps',    href: '/admin/tenders/applications', icon: ClipboardCheck, labelKey: 'sidebar.tendersApps',    group: 'opportunities', permission: Permission.TENDER_VIEW,    pending: 'tenders' },
      { key: 'tendersReports', href: '/admin/tenders/reports',      icon: BarChart2,      labelKey: 'sidebar.tendersReports', group: 'opportunities', permission: Permission.TENDER_REPORTS },
    ],
  },
  { key: 'jobs', href: '/admin/jobs/applications', icon: Briefcase, labelKey: 'sidebar.jobs', group: 'opportunities', permission: Permission.JOB_APPLICATIONS_VIEW,
    children: [
      { key: 'jobsManage',  href: '/admin/jobs/manage',       icon: FileText,       labelKey: 'sidebar.jobsManage',  group: 'opportunities', permission: Permission.JOB_APPLICATIONS_VIEW },
      { key: 'jobsApps',    href: '/admin/jobs/applications', icon: ClipboardCheck, labelKey: 'sidebar.jobsApps',    group: 'opportunities', permission: Permission.JOB_APPLICATIONS_VIEW, pending: 'jobs' },
      { key: 'jobsReports', href: '/admin/jobs/reports',      icon: BarChart2,      labelKey: 'sidebar.jobsReports', group: 'opportunities', permission: Permission.JOB_APPLICATIONS_VIEW },
    ],
  },
  { key: 'scholarship', href: '/admin/scholarships/applications', icon: Award, labelKey: 'sidebar.scholarship', group: 'opportunities', permission: Permission.SCHOLARSHIP_VIEW,
    children: [
      { key: 'scholarshipManage',  href: '/admin/scholarships/manage',       icon: FileText,       labelKey: 'sidebar.scholarshipManage',  group: 'opportunities', permission: Permission.SCHOLARSHIP_VIEW    },
      { key: 'scholarshipApps',    href: '/admin/scholarships/applications', icon: ClipboardCheck, labelKey: 'sidebar.scholarshipApps',    group: 'opportunities', permission: Permission.SCHOLARSHIP_VIEW,    pending: 'scholarships' },
      { key: 'scholarshipReports', href: '/admin/scholarships/reports',      icon: BarChart2,      labelKey: 'sidebar.scholarshipReports', group: 'opportunities', permission: Permission.SCHOLARSHIP_REPORTS },
    ],
  },
  { key: 'finance',   href: '/admin/donations',    icon: Wallet,          labelKey: 'sidebar.finance',   group: 'finance',   permission: Permission.DONATIONS_VIEW    },
  { key: 'projects',  href: '/admin/projects',     icon: Building2,        labelKey: 'sidebar.projects',  group: 'finance',   permission: Permission.CONTENT_VIEW      },
  { key: 'mosques',   href: '/admin/mosques',      icon: Landmark,        labelKey: 'sidebar.mosques',   group: 'community',   permission: Permission.MOSQUES_VIEW      },
  { key: 'schools',   href: '/admin/schools',      icon: GraduationCap,   labelKey: 'sidebar.schools',   group: 'community',   permission: Permission.SCHOOLS_VIEW      },
  { key: 'prayer',    href: '/admin/prayer-times', icon: Clock,           labelKey: 'sidebar.prayer',    group: 'community',   permission: Permission.PRAYER_TIMES_VIEW },
  { key: 'inbox',     href: '/admin/inbox',        icon: Inbox,           labelKey: 'sidebar.inbox',     group: 'communication', permission: Permission.CONTACT_MESSAGES_VIEW },
  { key: 'subscribers', href: '/admin/subscribers', icon: Mail,           labelKey: 'sidebar.subscribers', group: 'communication', permission: Permission.SUBSCRIBERS_VIEW },
  { key: 'dawah',     href: '/admin/dawah/courses', icon: Library,        labelKey: 'sidebar.dawah',     group: 'content', permission: Permission.DAWAH_VIEW,
    children: [
      { key: 'dawah-courses',    href: '/admin/dawah/courses',    icon: BookOpen,   labelKey: 'dawah.tabs.courses',    group: 'content', permission: Permission.DAWAH_VIEW   },
      { key: 'dawah-library',    href: '/admin/dawah/library',    icon: BookMarked, labelKey: 'dawah.tabs.library',    group: 'content', permission: Permission.DAWAH_VIEW   },
      { key: 'dawah-categories', href: '/admin/dawah/categories', icon: Tags,       labelKey: 'dawah.tabs.categories', group: 'content', permission: Permission.DAWAH_VIEW   },
      // The Dawah LANDING PAGE's wording lives under Content Management with every other
      // page's copy, not here. This nav item pointed at /admin/content/dawah — a content
      // editor reached through the Dawah section, so the one place an admin learns to
      // look for page copy did not list it. It is now a card on the Content hub, in the
      // Dawah Pages group beside the Library, Courses and Discussions listings.
      // What stays here is what Dawah OWNS: the records — courses, books, categories,
      // and the Q&A queues below.
      // Discussions moderation & scholar review — nested here for grouping. Each stays gated
      // on its OWN permission (moderate / verify), and the group filter below shows the Dawah
      // parent whenever a user can see ANY child. So a pure Moderator or Scholar who lacks
      // DAWAH_VIEW still reaches their queue under an expandable Dawah section (and the
      // collapsed rail links to their first visible child, never a page they can't open).
      // Two, not three. The old trio (all questions / report queue / scholar review) split
      // work that no longer divides: reports are gone with member-authored answers, and
      // "all questions" is now just the library with its filter cleared.
      { key: 'discussionsAll',    href: '/admin/dawah/discussions',             icon: MessagesSquare, labelKey: 'sidebar.discussionsAll',    group: 'content', permission: Permission.DISCUSSIONS_VERIFY },
      { key: 'discussionsReview', href: '/admin/dawah/discussions/submissions', icon: ClipboardCheck, labelKey: 'sidebar.discussionsReview', group: 'content', permission: Permission.DISCUSSIONS_VERIFY, pending: 'dawahQuestions' },
    ],
  },
  { key: 'content',   href: '/admin/content',      icon: BookOpen,        labelKey: 'sidebar.content',   group: 'content', permission: Permission.CONTENT_VIEW      },
  { key: 'drive',     href: '/admin/drive',        icon: HardDrive,       labelKey: 'sidebar.drive',     group: 'content', permission: Permission.DRIVE_ADMIN       },
  { key: 'users',     href: '/admin/users',        icon: Users,           labelKey: 'sidebar.users',     group: 'system', permission: Permission.USERS_VIEW        },
  { key: 'roles',     href: '/admin/roles',        icon: Shield,          labelKey: 'sidebar.roles',     group: 'system', permission: Permission.ROLES_VIEW        },
  { key: 'settings',  href: '/admin/settings',     icon: Settings,        labelKey: 'sidebar.settings',  group: 'system', permission: Permission.SYSTEM_SETTINGS   },
];

/**
 * The menu, cut by the kind of work rather than by who built what: someone who
 * handles applications finds every application under one heading, and someone
 * who edits the website never has to read past them.
 *
 * A group is listed only when the user can open something in it.
 */
type GroupKey =
  | 'overview'
  | 'services'
  | 'opportunities'
  | 'finance'
  | 'community'
  | 'communication'
  | 'content'
  | 'system';

const GROUPS: Array<{ key: GroupKey; labelKey: string }> = [
  { key: 'overview',      labelKey: 'sidebar.group.overview'      },
  { key: 'services',      labelKey: 'sidebar.group.services'      },
  { key: 'opportunities', labelKey: 'sidebar.group.opportunities' },
  { key: 'finance',       labelKey: 'sidebar.group.finance'       },
  { key: 'community',     labelKey: 'sidebar.group.community'     },
  { key: 'communication', labelKey: 'sidebar.group.communication' },
  { key: 'content',       labelKey: 'sidebar.group.content'       },
  { key: 'system',        labelKey: 'sidebar.group.system'        },
];

/** Which groups this person has folded away, remembered on this device. */
const FOLDED_KEY = 'rmc_admin_nav_folded';

function readFolded(): GroupKey[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(FOLDED_KEY) ?? '[]');
    return Array.isArray(saved) ? GROUPS.map((g) => g.key).filter((key) => saved.includes(key)) : [];
  } catch {
    return [];
  }
}

// Collapsed sidebar width in px (lg:w-16 = 4rem)
const COLLAPSED_W = 64;

interface SidebarNavItemProps {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  locale: string;
  label: string;
  badge?: number;
  /** Red for unread messages; amber for work waiting on staff. */
  badgeTone?: BadgeTone;
  /** What the number means, for a tooltip and for screen readers. */
  badgeLabel?: string;
  onMobileClose: () => void;
}

type BadgeTone = 'unread' | 'pending';

const BADGE_TONES: Record<BadgeTone, { pill: string; dot: string }> = {
  unread: { pill: 'bg-red-500 text-white', dot: 'bg-red-500 text-white' },
  // Quieter than the inbox's red: most sections have something pending most of
  // the time, and a sidebar full of red reads as a sidebar full of errors.
  pending: { pill: 'bg-amber-100 text-amber-800', dot: 'bg-amber-400 text-amber-950' },
};

const badgeText = (count: number) => (count > 99 ? '99+' : String(count));

/** The count tag on an expanded row. */
function CountTag({ count, tone, label, className = '' }: { count: number; tone: BadgeTone; label?: string; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      title={label}
      className={`inline-flex shrink-0 items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold leading-none tabular-nums ${BADGE_TONES[tone].pill} ${className}`}
    >
      <span aria-hidden={label ? true : undefined}>{badgeText(count)}</span>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

function SidebarNavItem({
  item, active, collapsed, locale, label, badge = 0, badgeTone = 'unread', badgeLabel, onMobileClose,
}: SidebarNavItemProps) {
  const [tooltipY, setTooltipY] = useState<number | null>(null);
  const Icon = item.icon;

  return (
    <li className={collapsed ? 'lg:flex lg:justify-center' : ''}>
      <Link
        href={`/${locale}${item.href}`}
        onClick={onMobileClose}
        onMouseEnter={(e) => {
          if (collapsed) {
            const rect = e.currentTarget.getBoundingClientRect();
            setTooltipY(rect.top + rect.height / 2);
          }
        }}
        onMouseLeave={() => setTooltipY(null)}
        className={`
          group relative flex items-center rounded-md transition-all duration-150
          h-10 px-2 gap-3
          ${collapsed ? 'lg:h-9 lg:w-9 lg:justify-center lg:px-0 lg:gap-0' : 'lg:h-9 lg:gap-2.5'}
          ${active
            ? 'bg-rmc-green/8 text-rmc-green'
            : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
          }
        `}
      >
        {active && (
          <span className={`absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-rmc-green ${
            collapsed ? 'lg:hidden' : ''
          }`} />
        )}

        <Icon className={`shrink-0 ${
          collapsed ? 'lg:w-[18px] lg:h-[18px] w-4 h-4' : 'w-4 h-4'
        } ${active ? 'text-rmc-green' : ''}`} />

        <span className={`text-[13px] font-medium truncate ${
          collapsed ? 'lg:hidden' : ''
        } ${active ? 'text-rmc-green font-semibold' : ''}`}>
          {label}
        </span>

        {/* Count — inline tag when expanded */}
        <CountTag
          count={badge}
          tone={badgeTone}
          label={badgeLabel}
          className={`ms-auto ${collapsed ? 'lg:hidden' : ''}`}
        />

        {/* Count — dot on the icon when collapsed (lg only) */}
        {badge > 0 && collapsed && (
          <span
            aria-hidden="true"
            className={`hidden lg:flex absolute top-0.5 right-0.5 items-center justify-center min-w-[15px] h-[15px] px-0.5 rounded-full text-[8px] font-bold leading-none ring-2 ring-white ${BADGE_TONES[badgeTone].dot}`}
          >
            {badgeText(badge)}
          </span>
        )}
      </Link>

      {/* Tooltip rendered via portal — escapes all overflow constraints */}
      {collapsed && tooltipY !== null && createPortal(
        <span
          style={{ top: tooltipY, left: COLLAPSED_W + 6 }}
          className="fixed z-[99999] -translate-y-1/2 px-2.5 py-1.5 text-[11px] font-semibold bg-gray-900 text-white rounded-lg whitespace-nowrap shadow-xl pointer-events-none hidden lg:block"
        >
          {label}
          {badge > 0 && badgeLabel ? ` · ${badgeLabel}` : ''}
        </span>,
        document.body,
      )}
    </li>
  );
}

interface SidebarNavGroupProps {
  item: NavItem;
  childrenItems: NavItem[];
  collapsed: boolean;
  locale: string;
  isActive: (href: string) => boolean;
  /** How many items are waiting on the queue a nav item owns (0 when it owns none). */
  pendingFor: (item: NavItem) => number;
  onMobileClose: () => void;
  mounted: boolean;
}

/**
 * A parent nav item that expands to reveal sub-pages (e.g. Dawah → Courses /
 * Library / Categories). Auto-opens when the current route is one of its
 * children, and stays openable/closable by hand otherwise.
 */
function SidebarNavGroup({
  item, childrenItems, collapsed, locale, isActive, pendingFor, onMobileClose, mounted,
}: SidebarNavGroupProps) {
  const t = useTranslations('admin');
  // Only the children this user can see are passed in, so the parent's total
  // never counts a queue the user could not open.
  const groupPending = childrenItems.reduce((sum, c) => sum + pendingFor(c), 0);
  /**
   * Exactly ONE child highlights, even when sibling routes nest.
   *
   * `isActive` is a prefix test, so on `/admin/dawah/discussions/submissions`
   * BOTH "All questions" (`/admin/dawah/discussions`) and "Member questions"
   * matched, and both lit up. The same holds for `/admin/tenders/applications` against
   * `/admin/tenders/applications/board/…`. Taking the LONGEST matching sibling picks the
   * most specific route — the page you are actually on.
   *
   * Collapses to `null`, never `undefined`: `anyActive` below tests `!== null`,
   * so an undefined would read as active and hold every group open.
   */
  const activeChildKey = childrenItems
    .filter((c) => isActive(c.href))
    .reduce<NavItem | null>((best, c) => (!best || c.href.length > best.href.length ? c : best), null)
    ?.key ?? null;
  const anyActive = activeChildKey !== null;
  const [open, setOpen] = useState(anyActive);
  // Navigating INTO a child opens the group; a manual collapse while already
  // active is preserved (anyActive doesn't change, so this effect won't re-fire).
  useEffect(() => { if (anyActive) setOpen(true); }, [anyActive]);

  // Collapsed rail: no room to expand, so the parent behaves like every other
  // collapsed item — an icon link with the hover tooltip. It links to the FIRST
  // VISIBLE child (childrenItems is already permission-filtered), never the
  // parent's own href, so a role that can't open the parent page (e.g. a
  // Moderator without DAWAH_VIEW) still lands somewhere it's allowed.
  const railHref = childrenItems[0]?.href ?? item.href;
  if (collapsed) {
    return mounted ? (
      <SidebarNavItem
        item={{ ...item, href: railHref }}
        active={anyActive}
        collapsed={collapsed}
        locale={locale}
        label={t(item.labelKey)}
        badge={groupPending}
        badgeTone="pending"
        badgeLabel={t('sidebar.pendingTag', { count: groupPending })}
        onMobileClose={onMobileClose}
      />
    ) : (
      <li className="lg:flex lg:justify-center">
        <Link
          href={`/${locale}${railHref}`}
          className={`relative flex items-center rounded-md h-10 px-2 gap-3 lg:h-9 lg:w-9 lg:justify-center lg:px-0 lg:gap-0 ${
            anyActive ? 'bg-rmc-green/8 text-rmc-green' : 'text-gray-500'
          }`}
        >
          <item.icon className={`shrink-0 w-4 h-4 ${anyActive ? 'text-rmc-green' : ''}`} />
        </Link>
      </li>
    );
  }

  const Icon = item.icon;
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`group relative flex w-full items-center rounded-md transition-all duration-150 h-10 px-2 gap-3 lg:h-9 lg:gap-2.5 ${
          anyActive ? 'text-rmc-green' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
        }`}
      >
        <Icon className={`shrink-0 w-4 h-4 ${anyActive ? 'text-rmc-green' : ''}`} />
        <span className={`text-[13px] font-medium truncate ${anyActive ? 'text-rmc-green font-semibold' : ''}`}>
          {t(item.labelKey)}
        </span>
        {/* Closed, the parent speaks for its children; open, the child carries
            the tag itself and repeating it here would count the queue twice. */}
        {!open && (
          <CountTag
            count={groupPending}
            tone="pending"
            label={t('sidebar.pendingTag', { count: groupPending })}
            className="ms-auto"
          />
        )}
        <ChevronDown
          className={`${!open && groupPending > 0 ? '' : 'ms-auto'} h-3.5 w-3.5 shrink-0 text-gray-400 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <ul className="mt-px space-y-px">
          {childrenItems.map((c) => {
            const active = c.key === activeChildKey;
            const CIcon = c.icon;
            return (
              <li key={c.key}>
                <Link
                  href={`/${locale}${c.href}`}
                  onClick={onMobileClose}
                  className={`relative flex items-center rounded-md h-9 ps-9 pe-2 gap-2.5 text-[13px] transition-all duration-150 ${
                    active
                      ? 'bg-rmc-green/8 text-rmc-green font-semibold'
                      : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-rmc-green" />
                  )}
                  <CIcon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{t(c.labelKey)}</span>
                  <CountTag
                    count={pendingFor(c)}
                    tone="pending"
                    label={t('sidebar.pendingTag', { count: pendingFor(c) })}
                    className="ms-auto"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

interface Props {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}

export function AdminSidebar({ collapsed, onToggle, mobileOpen, onMobileClose }: Props) {
  const t = useTranslations('admin');
  const { locale } = useParams<{ locale: string }>();
  const pathname = usePathname();
  const { user, hasPermission, logout } = useAuth();
  const { unread: unreadCount } = useInboxUnread();
  const { counts: pendingCounts } = usePendingCounts();
  const pendingFor = (item: NavItem) => (item.pending ? pendingCounts[item.pending] ?? 0 : 0);
  const [mounted, setMounted] = useState(false);
  const [folded, setFolded] = useState<GroupKey[]>([]);
  const navId = useId();

  useEffect(() => {
    setMounted(true);
    setFolded(readFolded());
  }, []);

  const isActive = (href: string) => {
    const full = `/${locale}${href}`;
    return href === '/admin' ? pathname === full : pathname.startsWith(full);
  };

  const canSee = (item: NavItem) => !item.permission || hasPermission(item.permission);

  const saveFolded = (next: GroupKey[]) => {
    setFolded(next);
    try {
      window.localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: the menu still folds, it just forgets on reload.
    }
  };
  const toggleGroup = (key: GroupKey) =>
    saveFolded(folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key]);

  // Arriving on a page unfolds its group, so the highlighted page is never out
  // of sight. Folding it again by hand afterwards sticks: this runs on arrival only.
  const activeGroup =
    NAV_ITEMS.find((i) => [i, ...(i.children ?? [])].some((n) => isActive(n.href)))?.group ?? null;
  useEffect(() => {
    if (activeGroup) setFolded((now) => (now.includes(activeGroup) ? now.filter((k) => k !== activeGroup) : now));
  }, [activeGroup]);

  const handleLogout = async () => {
    await logout();
    window.location.href = `/${locale}/login`;
  };

  return (
    <aside
      className={`
        fixed inset-y-0 left-0 z-40 flex flex-col bg-white border-r border-gray-100
        transition-transform duration-200 ease-in-out
        w-64 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}
        lg:translate-x-0 ${collapsed ? 'lg:w-16' : 'lg:w-60'}
      `}
    >
      {/* Brand / header */}
      <div className={`flex items-center h-14 px-4 border-b border-gray-100 shrink-0 ${
        collapsed ? 'lg:justify-center' : 'justify-between gap-2.5'
      }`}>
        <Link href={`/${locale}/admin`} className="flex items-center gap-2.5 min-w-0" onClick={onMobileClose}>
          <div className="w-7 h-7 rounded-lg bg-rmc-green flex items-center justify-center shrink-0">
            <Image src="/logo.webp" alt="RMC" width={20} height={20} className="object-contain" />
          </div>
          <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
            <p className="text-[13px] font-bold text-gray-900 leading-none truncate">RMC Admin</p>
            <p className="text-[10px] text-gray-400 leading-none mt-0.5 uppercase tracking-wide truncate">
              {t('sidebar.panel')}
            </p>
          </div>
        </Link>

        <button
          onClick={onToggle}
          className={`hidden lg:flex w-6 h-6 items-center justify-center rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors shrink-0 ${
            collapsed ? 'lg:hidden' : ''
          }`}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={onMobileClose}
          className="lg:hidden ml-auto p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation — overflow-x-hidden is safe now because tooltips use portals */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden py-3">
        {GROUPS.map((group) => {
          // A leaf shows when its own permission is held. A PARENT shows when the user can
          // see the parent itself OR any of its children — otherwise nesting a queue under a
          // section the role can't open (e.g. discussions under DAWAH_VIEW-gated Dawah) would
          // hide it. Children are re-filtered by their own permission where they're rendered.
          const items = NAV_ITEMS.filter((i) => {
            if (i.group !== group.key) return false;
            const kids = (i.children ?? []).filter(canSee);
            return canSee(i) || kids.length > 0;
          });
          if (!items.length) return null;
          const open = !folded.includes(group.key);
          const listId = `${navId}-${group.key}`;
          // What a folded group is hiding: the work waiting in it, and unread mail.
          const waiting = items.reduce(
            (sum, i) => sum + pendingFor(i) + (i.children ?? []).filter(canSee).reduce((n, c) => n + pendingFor(c), 0),
            0,
          );
          const unreadHere = items.some((i) => i.key === 'inbox') ? unreadCount : 0;
          return (
            <div
              key={group.key}
              className={`mb-3 ${
                collapsed ? 'lg:px-2 px-3 lg:border-t lg:border-gray-100 lg:pt-3 lg:first:border-t-0 lg:first:pt-0' : 'px-3'
              }`}
            >
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                aria-expanded={open}
                aria-controls={listId}
                className={`group/head mb-0.5 flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-start text-[11px] font-semibold text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40 ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                <span className="truncate">{t(group.labelKey)}</span>
                {!open && (
                  <span className="ms-auto flex items-center gap-1">
                    <CountTag count={waiting} tone="pending" label={t('sidebar.pendingTag', { count: waiting })} />
                    <CountTag count={unreadHere} tone="unread" />
                  </span>
                )}
                <ChevronDown
                  aria-hidden="true"
                  className={`${open || waiting + unreadHere === 0 ? 'ms-auto' : ''} h-3 w-3 shrink-0 text-gray-300 transition-transform duration-200 group-hover/head:text-gray-500 ${
                    open ? '' : '-rotate-90 rtl:rotate-90'
                  }`}
                />
              </button>

              {/* Folded hides the list — except on the icon rail, which has no
                  headings to unfold it with and so always shows every icon. */}
              <ul id={listId} className={`space-y-px ${open ? '' : collapsed ? 'hidden lg:block' : 'hidden'}`}>
                {items.map((item) => {
                  const kids = (item.children ?? []).filter(canSee);
                  if (kids.length > 0) {
                    return (
                      <SidebarNavGroup
                        key={item.key}
                        item={item}
                        childrenItems={kids}
                        collapsed={collapsed}
                        locale={locale}
                        isActive={isActive}
                        pendingFor={pendingFor}
                        onMobileClose={onMobileClose}
                        mounted={mounted}
                      />
                    );
                  }
                  return mounted ? (
                    <SidebarNavItem
                      key={item.key}
                      item={item}
                      active={isActive(item.href)}
                      collapsed={collapsed}
                      locale={locale}
                      label={t(item.labelKey)}
                      // The inbox counts unread messages (red); every other
                      // section counts work waiting on staff (amber).
                      {...(item.key === 'inbox'
                        ? { badge: unreadCount }
                        : {
                            badge: pendingFor(item),
                            badgeTone: 'pending' as const,
                            badgeLabel: t('sidebar.pendingTag', { count: pendingFor(item) }),
                          })}
                      onMobileClose={onMobileClose}
                    />
                  ) : (
                    // SSR placeholder — no tooltip, no portal
                    <li key={item.key}>
                      <Link
                        href={`/${locale}${item.href}`}
                        className={`
                          relative flex items-center rounded-md transition-all duration-150
                          h-10 px-2 gap-3
                          ${collapsed ? 'lg:h-9 lg:w-9 lg:justify-center lg:px-0 lg:gap-0' : 'lg:h-9 lg:gap-2.5'}
                          ${isActive(item.href) ? 'bg-rmc-green/8 text-rmc-green' : 'text-gray-500'}
                        `}
                      >
                        <item.icon className={`shrink-0 w-4 h-4 ${isActive(item.href) ? 'text-rmc-green' : ''}`} />
                        <span className={`text-[13px] font-medium truncate ${collapsed ? 'lg:hidden' : ''}`}>
                          {t(item.labelKey)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Footer */}
      <div className={`border-t border-gray-100 py-3 shrink-0 ${
        collapsed ? 'lg:px-2 lg:flex lg:justify-center px-3' : 'px-3'
      }`}>
        {collapsed && mounted && (
          <ExpandButton onToggle={onToggle} />
        )}

        <div className={`space-y-px ${collapsed ? 'lg:hidden' : ''}`}>
          <div className="flex items-center gap-2.5 px-2 py-2 rounded-md">
            <div className="w-7 h-7 rounded-full bg-rmc-green flex items-center justify-center text-white text-[11px] font-bold shrink-0">
              {user?.firstName?.[0]}{user?.lastName?.[0]}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold text-gray-900 truncate leading-none">
                {user?.firstName} {user?.lastName}
              </p>
              <p className="text-[10px] text-gray-400 truncate capitalize leading-none mt-0.5">{user?.role}</p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 w-full px-2 py-2 rounded-md text-[13px] text-gray-500 hover:text-red-500 hover:bg-red-50 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {t('sidebar.logout')}
          </button>
        </div>
      </div>
    </aside>
  );
}

function ExpandButton({ onToggle }: { onToggle: () => void }) {
  const [showTooltip, setShowTooltip] = useState(false);
  const [tooltipY, setTooltipY] = useState(0);

  return (
    <>
      <button
        onClick={onToggle}
        onMouseEnter={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setTooltipY(rect.top + rect.height / 2);
          setShowTooltip(true);
        }}
        onMouseLeave={() => setShowTooltip(false)}
        className="hidden lg:flex w-9 h-9 items-center justify-center rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
      >
        <ChevronRight className="w-4 h-4" />
      </button>

      {showTooltip && createPortal(
        <span
          style={{ top: tooltipY, left: COLLAPSED_W + 6 }}
          className="fixed z-[99999] -translate-y-1/2 px-2.5 py-1.5 text-[11px] font-semibold bg-gray-900 text-white rounded-lg whitespace-nowrap shadow-xl pointer-events-none hidden lg:block"
        >
          Expand
        </span>,
        document.body,
      )}
    </>
  );
}
