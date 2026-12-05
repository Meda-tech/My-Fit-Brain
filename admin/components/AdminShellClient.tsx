'use client';

import { useEffect, useState } from 'react';
import Link, { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  ClipboardList,
  BookOpen,
  ShieldCheck,
  CalendarCheck,
  CalendarClock,
  Settings,
  Presentation,
  LogOut,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  CreditCard,
  ShoppingBag,
  PhoneCall,
  UserX,
  Package,
  AlarmClock,
} from 'lucide-react';
import { StaffRole } from '../lib/types';
import { ROLE_LABELS } from '../lib/roles';
import { Footer, Logo, cn } from './brand';
import { SIDEBAR_COOKIE } from './sidebar-cookie';
import { ReadOnlyBanner } from './ReadOnlyBanner';

interface AdminShellClientProps {
  fullName: string;
  role: StaffRole;
  initialCollapsed: boolean;
  /** Read-only mode is on (Settings): every page shows the banner. */
  readOnly?: boolean;
  children: React.ReactNode;
}

// Fixed geometry: the panel is always 264px wide and the aside clips it to 80px when collapsed.
// Every icon sits on the same 40px centre line in both states, so only the labels fade.
const RAIL = 80;
const FULL = 264;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return (first + last).toUpperCase();
}

type Tip = { label: string; top: number } | null;

// Shown on the clicked nav item until the next page arrives, so a click never feels ignored.
function NavPending() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={cn(
        'ml-auto h-2 w-2 shrink-0 rounded-full bg-coral transition-opacity',
        pending ? 'opacity-100 motion-safe:animate-pulse' : 'opacity-0'
      )}
    />
  );
}

export function AdminShellClient({
  fullName,
  role,
  initialCollapsed,
  readOnly = false,
  children,
}: AdminShellClientProps) {
  const pathname = usePathname();
  const isSuperAdmin = role === 'super_admin';
  const roleLabel = ROLE_LABELS[role];

  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [tip, setTip] = useState<Tip>(null);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    setTip(null);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? 'collapsed' : 'expanded'}; path=/; max-age=31536000; samesite=lax`;
  };

  // The drawer counts as open only on the page where it was opened, so navigating closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const mobileOpen = openedOn === pathname;

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenedOn(null);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileOpen]);

  // CRM staff have two pages: My tasks (their CRM calls) and CRM (the packages of their own clients). No clients,
  // assessments or reports for them, in the menu, on the pages and in the database.
  const isCrmRole = role === 'crm';
  // The process coordinator has one page: Team follow-ups (who is late, read only).
  const isPcRole = role === 'pc';
  const navItems = isPcRole
    ? [{ href: '/follow-ups', label: 'Team follow-ups', icon: AlarmClock }]
    : isCrmRole
    ? [
        { href: '/tasks', label: 'My tasks', icon: PhoneCall },
        { href: '/crm', label: 'CRM', icon: Package },
      ]
    : [
    { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/clients', label: 'Clients', icon: Users },
    { href: '/assessments', label: 'Assessments', icon: ClipboardList },
    // My presentations: counsellors (their own) and super admins (all).
    ...(role === 'counsellor' || isSuperAdmin ? [{ href: '/presentations', label: 'My presentations', icon: Presentation }] : []),
    // My sessions: the package sessions of a counsellor (their own) and super admins (all).
    ...(role === 'counsellor' || isSuperAdmin ? [{ href: '/sessions', label: 'My sessions', icon: CalendarCheck }] : []),
    // Questionnaires: super admins and counsellors; coordinators have no access (owner, 2026-11-20).
    ...(role === 'coordinator' ? [] : [{ href: '/questionnaires', label: 'Questionnaires', icon: BookOpen }]),
    // Purchases and payments: super admins and coordinators only (RLS: purchases_select, can_view_payments()).
    ...(role === 'super_admin' || role === 'coordinator'
      ? [
          { href: '/tasks', label: 'My tasks', icon: PhoneCall },
          { href: '/purchases', label: 'Purchases', icon: ShoppingBag },
          { href: '/payments', label: 'Payments', icon: CreditCard },
          { href: '/under-18', label: 'Under 18', icon: UserX },
        ]
      : []),
    // CRM: the packages that have started (super admins see all).
    ...(isSuperAdmin ? [{ href: '/crm', label: 'CRM', icon: Package }] : []),
    // Team follow-ups: the process coordinator's page; super admins see it too.
    ...(isSuperAdmin ? [{ href: '/follow-ups', label: 'Team follow-ups', icon: AlarmClock }] : []),
    // Counsellor availability and Team: super admins only.
    ...(isSuperAdmin
      ? [
          { href: '/availability', label: 'Counsellor availability', icon: CalendarClock },
          { href: '/team', label: 'Team', icon: ShieldCheck },
          { href: '/settings', label: 'Settings', icon: Settings },
        ]
      : []),
  ];

  // Tooltip for the collapsed rail: one fixed element beside the hovered/focused item.
  const tipHandlers = (label: string, enabled: boolean) =>
    enabled
      ? {
          onMouseEnter: (e: React.MouseEvent<HTMLElement>) =>
            setTip({ label, top: e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2 }),
          onMouseLeave: () => setTip(null),
          onFocus: (e: React.FocusEvent<HTMLElement>) =>
            setTip({ label, top: e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2 }),
          onBlur: () => setTip(null),
        }
      : {};

  const itemBase =
    'flex h-11 w-full items-center gap-3 rounded-input pl-4.5 pr-3 text-[15px] font-medium transition-colors';

  // `rail` = desktop collapsed. Labels stay in the DOM and fade, so nothing re-flows.
  const renderPanel = (rail: boolean) => {
    const labelClass = cn(
      'whitespace-nowrap transition-opacity duration-200',
      rail ? 'opacity-0' : 'opacity-100'
    );
    return (
      <div className="flex h-full w-66 flex-col bg-night text-white">
        {/* Brand */}
        <div className="relative h-16 shrink-0 border-b border-white/10">
          <Link
            href="/dashboard"
            aria-label="My Fit Brain staff home"
            {...tipHandlers('Dashboard', rail)}
            className="absolute inset-0 flex items-center"
          >
            <span
              className={cn(
                'absolute left-5 transition-opacity duration-200',
                rail ? 'opacity-100' : 'pointer-events-none opacity-0'
              )}
            >
              <Logo variant="icon" tone="reverse" width={40} />
            </span>
            <span
              className={cn(
                'absolute left-4 transition-opacity duration-200',
                rail ? 'pointer-events-none opacity-0' : 'opacity-100'
              )}
            >
              <Logo variant="horizontal" tone="reverse" width={140} />
            </span>
          </Link>
        </div>

        {/* Navigation */}
        <nav aria-label="Main administration" className="sidebar-scroll flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
          <p
            className={cn(
              'h-8 pl-4.5 pt-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-mist/80',
              labelClass
            )}
            aria-hidden={rail}
          >
            Menu
          </p>
          <ul className="space-y-1">
            {navItems.map(({ href, label, icon: Icon }) => {
              // One assessment lives at /attempts/<id>; it belongs to Assessments.
              const active =
                pathname === href || pathname.startsWith(`${href}/`) || (href === '/assessments' && pathname.startsWith('/attempts/'));
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-label={rail ? label : undefined}
                    aria-current={active ? 'page' : undefined}
                    {...tipHandlers(label, rail)}
                    className={cn(
                      itemBase,
                      active ? 'bg-mist font-semibold text-teal' : 'text-white hover:bg-white/10'
                    )}
                  >
                    <Icon size={20} strokeWidth={2} aria-hidden className="shrink-0" />
                    <span className={labelClass}>{label}</span>
                    <NavPending />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* User, sign out, collapse */}
        <div className="shrink-0 space-y-1 border-t border-white/10 px-3 py-3">
          <div
            tabIndex={rail ? 0 : -1}
            {...tipHandlers(`${fullName} · ${roleLabel}`, rail)}
            className="flex h-14 items-center gap-3 rounded-input pl-2 pr-3 outline-offset-2"
          >
            <span
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mist font-heading text-[14px] font-semibold text-teal"
            >
              {initials(fullName)}
            </span>
            <div className={cn('min-w-0', labelClass)}>
              <p className="truncate text-[14px] font-semibold text-white">{fullName}</p>
              <p className="text-[12px] font-medium uppercase tracking-[0.06em] text-mist">{roleLabel}</p>
            </div>
          </div>

          <form action="/api/auth/signout" method="POST">
            <button
              type="submit"
              aria-label={rail ? 'Sign out' : undefined}
              {...tipHandlers('Sign out', rail)}
              className={cn(itemBase, 'text-white hover:bg-white/10')}
            >
              <LogOut size={20} strokeWidth={2} aria-hidden className="shrink-0" />
              <span className={labelClass}>Sign out</span>
            </button>
          </form>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-cream">
      {/* Desktop sidebar */}
      <aside
        style={{ width: collapsed ? RAIL : FULL }}
        className="fixed inset-y-0 left-0 z-30 hidden overflow-hidden transition-[width] duration-200 ease-out lg:block print:hidden"
      >
        {renderPanel(collapsed)}
      </aside>

      {/* Collapse handle on the sidebar edge, always in the same place */}
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
        aria-expanded={!collapsed}
        {...tipHandlers(collapsed ? 'Expand menu' : 'Collapse menu', true)}
        style={{ left: (collapsed ? RAIL : FULL) - 14 }}
        className="fixed top-12.5 z-40 hidden print:hidden h-7 w-7 items-center justify-center rounded-full border border-sand bg-white text-teal shadow-card transition-[left,background-color] duration-200 ease-out hover:bg-mist lg:flex"
      >
        {collapsed ? (
          <PanelLeftOpen size={15} strokeWidth={2} aria-hidden />
        ) : (
          <PanelLeftClose size={15} strokeWidth={2} aria-hidden />
        )}
      </button>

      {/* Rail tooltip */}
      {tip && (
        <div
          role="tooltip"
          style={{ top: tip.top, left: (collapsed ? RAIL : FULL) + 14 }}
          className="pointer-events-none fixed z-50 hidden -translate-y-1/2 whitespace-nowrap rounded-input bg-ink px-3 py-1.5 text-[13px] font-medium text-white shadow-card lg:block"
        >
          {tip.label}
        </div>
      )}

      {/* Mobile top bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between bg-night px-2 lg:hidden print:hidden">
        <button
          type="button"
          onClick={() => setOpenedOn(pathname)}
          aria-label="Open menu"
          aria-expanded={mobileOpen}
          aria-controls="admin-mobile-drawer"
          className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/10"
        >
          <Menu size={22} strokeWidth={2} aria-hidden />
        </button>
        <Link href="/dashboard" aria-label="My Fit Brain staff home">
          <Logo variant="horizontal" tone="reverse" width={120} />
        </Link>
        <span
          aria-hidden
          className="mr-1 flex h-9 w-9 items-center justify-center rounded-full bg-mist font-heading text-[13px] font-semibold text-teal"
        >
          {initials(fullName)}
        </span>
      </header>

      {/* Mobile drawer */}
      <div
        className={cn('fixed inset-0 z-40 lg:hidden print:hidden', mobileOpen ? '' : 'pointer-events-none')}
        aria-hidden={!mobileOpen}
        inert={!mobileOpen}
      >
        <div
          onClick={() => setOpenedOn(null)}
          className={cn(
            'absolute inset-0 bg-night/50 transition-opacity duration-200',
            mobileOpen ? 'opacity-100' : 'opacity-0'
          )}
        />
        <div
          id="admin-mobile-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className={cn(
            'absolute inset-y-0 left-0 w-66 max-w-[85vw] overflow-hidden shadow-card transition-transform duration-200 ease-out',
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          )}
        >
          {renderPanel(false)}
          <button
            type="button"
            onClick={() => setOpenedOn(null)}
            aria-label="Close menu"
            className="absolute right-2 top-2.5 flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/10"
          >
            <X size={22} strokeWidth={2} aria-hidden />
          </button>
        </div>
      </div>

      {/* Content */}
      <div
        className={cn(
          'flex min-h-screen min-w-0 flex-col overflow-x-clip transition-[padding] duration-200 ease-out',
          collapsed ? 'lg:pl-20' : 'lg:pl-66',
          'print:min-h-0 print:pl-0'
        )}
      >
        {readOnly && <ReadOnlyBanner superAdmin={isSuperAdmin} />}
        <main className="mx-auto w-full min-w-0 max-w-300 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-10 print:max-w-none print:p-0">
          {children}
        </main>
        <Footer className="print:hidden" />
      </div>
    </div>
  );
}
