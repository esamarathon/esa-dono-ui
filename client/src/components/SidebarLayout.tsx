import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { ChevronsLeftIcon, ChevronsRightIcon } from './icons';

export interface SidebarNavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: (props: { className?: string }) => ReactNode;
}

/** A labelled section of staff navigation (#238): heading above its items. */
export interface SidebarNavGroup {
  heading: string;
  items: SidebarNavItem[];
}

interface SidebarLayoutProps {
  title: string;
  /** Grouped navigation; headings hide when the sidebar is collapsed. */
  groups: SidebarNavGroup[];
  storageKey: string;
  footer?: (collapsed: boolean) => ReactNode;
  /** The site nav bar, kept at the top of the staff shell as on the site pages
   *  (#467). Its account menu is the single one on staff screens. */
  topbar?: ReactNode;
  /** Right side of the location bar above the content (e.g. the moderator
   *  channel filter, which applies to the page currently shown). */
  header?: ReactNode;
}

export default function SidebarLayout({
  title,
  groups,
  storageKey,
  footer,
  topbar,
  header,
}: SidebarLayoutProps) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(storageKey) !== '0');
  const { pathname } = useLocation();
  const asideRef = useRef<HTMLElement>(null);

  // The active gradient is the one persistent highlight (#466). A route change
  // never moves focus, and in Safari and Firefox a mouse click does not move it
  // either, so a link focused before the change keeps its focus ring — a stale
  // highlight next to the new screen's. Drop focus from sidebar entries that
  // are no longer the active one; the active entry keeps it, so keyboard
  // navigation does not lose its place.
  useEffect(() => {
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      asideRef.current?.contains(focused) &&
      focused.getAttribute('aria-current') !== 'page'
    ) {
      focused.blur();
    }
  }, [pathname]);

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      localStorage.setItem(storageKey, next ? '1' : '0');
      return next;
    });
  };

  // Location-bar label (#238): the active nav item, falling back to its
  // section (e.g. a donation detail page shows its list's label).
  const activeItem = groups
    .flatMap((g) => g.items)
    .find((n) =>
      n.end ? pathname === n.to : pathname === n.to || pathname.startsWith(`${n.to}/`),
    );

  return (
    // App-shell layout (#64): the outer container is pinned to exactly one
    // viewport height and never scrolls itself. The site nav bar keeps its
    // natural height on top (#467); the sidebar and the main content area below
    // it are each their own independent scroll container (overflow-y-auto), so
    // a long nav list or a long page of content can each scroll on their own
    // without moving the other — previously this was `min-h-screen` with a
    // `sticky` sidebar, which meant the whole *document* scrolled as one long
    // page and any page-level two-column layout (e.g. AdminDonors' donor list +
    // detail panel) shared that same single scroll, growing the page instead of
    // scrolling internally.
    <div className="flex h-screen overflow-hidden flex-col">
      {topbar}
      <div className="flex min-h-0 flex-1">
        <aside
          ref={asideRef}
          className={`flex flex-col p-4 overflow-y-auto transition-[width] duration-150 ${collapsed ? 'w-16' : 'w-52'}`}
          style={{ background: 'var(--bg)', borderRight: '1px solid var(--border)' }}
        >
          <div
            className={`font-display text-2xl mb-6 uppercase text-d-yellow ${collapsed ? 'text-center text-base' : ''}`}
          >
            {collapsed ? title.slice(0, 1) : title}
          </div>
          {groups.map((group) => (
            <div key={group.heading}>
              {!collapsed && (
                <div className="font-mono mt-4 mb-1 px-3 text-[10px] uppercase tracking-widest text-off-white/40">
                  {group.heading}
                </div>
              )}
              <nav className="space-y-1">
                {group.items.map((n) => (
                  // Hover brightening is for hover-capable pointers only (#466):
                  // a tap applies :hover that iOS Safari does not reliably take
                  // off the previous item, and that reads as a second highlight.
                  <NavLink
                    key={n.to}
                    to={n.to}
                    end={n.end}
                    title={collapsed ? n.label : undefined}
                    className={({ isActive }) =>
                      `flex items-center gap-2 px-3 py-2 rounded-sm font-data font-bold text-sm tracking-wider uppercase ${collapsed ? 'justify-center' : ''} ${isActive ? 'text-off-white' : 'text-off-white/55 [@media(hover:hover)]:hover:text-off-white'}`
                    }
                    style={({ isActive }) =>
                      isActive ? { background: 'var(--grad)', color: 'var(--on-brand)' } : {}
                    }
                  >
                    <n.icon className="w-4 h-4 shrink-0" />
                    {!collapsed && <span>{n.label}</span>}
                  </NavLink>
                ))}
              </nav>
            </div>
          ))}
          <button
            onClick={toggle}
            title={collapsed ? 'expand' : 'collapse'}
            className={`flex items-center gap-2 px-3 py-2 font-mono text-sm tracking-wider uppercase text-off-white/55 hover:text-off-white mt-2 ${collapsed ? 'justify-center' : ''}`}
          >
            {collapsed ? (
              <ChevronsRightIcon className="w-4 h-4" />
            ) : (
              <>
                <ChevronsLeftIcon className="w-4 h-4" />
                <span>collapse</span>
              </>
            )}
          </button>
          {footer?.(collapsed)}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Location bar (#238): where the user is, plus page-scoped controls
              on the right, always visible above the scrolling content. The
              account menu lives in the top nav bar (#467), not here. */}
          <div
            // Grows below 1024px, where the controls need lines of their own.
            className="flex h-10 max-lg:h-auto max-lg:min-h-10 max-lg:flex-wrap max-lg:py-1 shrink-0 items-center justify-between gap-x-3 px-6"
            style={{
              background: 'var(--bg)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <span className="font-mono text-xs uppercase tracking-widest text-off-white/50">
              {activeItem?.label}
            </span>
            {header && (
              <div className="flex min-w-0 max-sm:w-full items-center gap-3">{header}</div>
            )}
          </div>
          <main className="flex-1 overflow-y-auto p-8">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
