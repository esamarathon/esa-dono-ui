import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ChevronDownIcon, UsersIcon } from './icons';
import ThemeSelect from './ThemeSelect';
import ThemeVariantSelect from './ThemeVariantSelect';
import { hasAdminAccess, hasModeratorAccess, type SessionDonor } from '../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

const menuLinkClass =
  'block px-3 py-2 rounded-sm font-data font-bold text-sm tracking-wider uppercase text-off-white/80 hover:text-off-white hover:bg-white/5';

/**
 * The single account menu at the top right (#344): the theme settings and the
 * login entry (or the signed-in donor's links) live behind one profile icon,
 * so the navbar and the staff location bar carry no inline controls.
 *
 * The account section is chosen explicitly, never inferred from a missing
 * donor: staff surfaces (`variant: 'staff'`) get theme settings only, while
 * the site navbar always passes `donor` (null when signed out) with a working
 * `onLogout`.
 */
export type ProfileMenuProps =
  | { variant: 'staff' }
  | {
      variant?: 'site';
      // Only the identity fields rendered here (email, balance, role) — Navbar
      // fills them from the session probe, not the full wallet (issue #135).
      donor: SessionDonor | null | undefined;
      onLogout: () => void;
    };

export default function ProfileMenu(props: ProfileMenuProps) {
  const site = props.variant === 'staff' ? null : props;
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="account menu"
        aria-haspopup="true"
        aria-expanded={open}
        title="account"
        className="flex items-center gap-1 px-1 py-1 text-off-white/80 hover:text-off-white"
      >
        <UsersIcon className="w-6 h-6" />
        <ChevronDownIcon
          className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className="absolute right-0 top-full mt-2 w-64 btrl-panel p-2 z-50"
          style={{ background: 'var(--surface-raised)' }}
        >
          <div className="flex flex-col gap-2 px-3 py-2">
            <ThemeSelect />
            <ThemeVariantSelect />
          </div>
          {site && (
            <>
              <div className="my-1" style={{ borderTop: '1px solid var(--border)' }} />
              {site.donor ? (
                <>
                  <div className="px-3 py-2">
                    <p className="font-mono text-sm tracking-widest uppercase text-d-yellow">
                      Logged in as
                    </p>
                    <p className="font-data font-bold text-sm text-off-white truncate">
                      {site.donor.email}
                    </p>
                    <p className="font-data text-sm text-off-white/55">
                      {fmt(site.donor.balance_remaining)}
                    </p>
                  </div>
                  <NavLink to="/wallet" onClick={() => setOpen(false)} className={menuLinkClass}>
                    Wallet
                  </NavLink>
                  {hasModeratorAccess(site.donor.role) && (
                    <NavLink
                      to="/moderate"
                      onClick={() => setOpen(false)}
                      className={menuLinkClass}
                    >
                      Moderate
                    </NavLink>
                  )}
                  {hasAdminAccess(site.donor.role) && (
                    <NavLink to="/admin" onClick={() => setOpen(false)} className={menuLinkClass}>
                      Admin
                    </NavLink>
                  )}
                  <button
                    onClick={() => {
                      site.onLogout();
                      setOpen(false);
                    }}
                    className={`${menuLinkClass} w-full text-left`}
                  >
                    Logout
                  </button>
                </>
              ) : (
                <NavLink to="/wallet" onClick={() => setOpen(false)} className={menuLinkClass}>
                  login
                </NavLink>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
