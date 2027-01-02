import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getSession } from '../api/donor';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { useTheme } from '../context/ThemeContext';
import { navMarkSrcFor } from '../lib/theme';
import { isSessionActive, endSession, hasStaffKey } from '../utils/authToken';
import { useOptionalDraftPledge } from '../context/DraftPledgeContext';
import { DEFAULT_DONATION_CENTS } from '../config';
import ProfileMenu from './ProfileMenu';
import type { SessionDonor } from '../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function Navbar({ total }: { total?: ReactNode }) {
  const [donor, setDonor] = useState<SessionDonor | null>(null);
  const [staffKey, setStaffKey] = useState(hasStaffKey);
  const { flags } = useFeatureFlags();
  const { resolved, season } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  // The resume call to action reads the shell's draft store (#467). Staff
  // shells render this nav bar without one — staff screens never couple to the
  // browser draft (#193) — so there the call to action is the plain "donate",
  // as inside the donation flow itself. `/` counts as inside the flow too
  // (#576).
  const draft = useOptionalDraftPledge()?.draft ?? null;
  // The donate page saves a draft as soon as it opens. Only a draft the donor
  // worked on is a donation to resume.
  const started =
    draft &&
    (draft.selections.length > 0 ||
      draft.amountCents !== DEFAULT_DONATION_CENTS ||
      draft.lastStep === 'review' ||
      draft.pendingToken !== null);
  const resume = started && location.pathname !== '/' && !location.pathname.startsWith('/donate');
  const donatePath = draft
    ? `${draft.path}?${new URLSearchParams({
        step: draft.lastStep,
        tab: draft.tab,
        ...(draft.channelId ? { channel: draft.channelId } : {}),
      })}`
    : '/donate';

  useEffect(() => {
    const refresh = () => {
      setStaffKey(hasStaffKey());
      if (!isSessionActive()) {
        setDonor(null);
        return;
      }
      getSession()
        .then((session) => setDonor(session.authenticated ? session.donor : null))
        .catch(() => setDonor(null));
    };
    refresh();
    window.addEventListener('donor-token-changed', refresh);
    return () => window.removeEventListener('donor-token-changed', refresh);
  }, [location.pathname, location.search]);

  const logout = async () => {
    await endSession();
    setDonor(null);
    navigate('/');
  };

  return (
    <nav
      className={`flex items-center gap-6 px-6 py-4 border-b max-sm:gap-3 max-[374px]:gap-2 max-sm:px-4 ${
        // With the total raised (#581) the navbar stays while scrolling
        // (decisions 1 and 10): on desktop the whole row, on phones only the
        // total's row — the links row (56px: the 40px mark + pt-4) scrolls off
        // above it. What sticks below it starts at --nav-bottom (index.css).
        total
          ? 'donor-nav sticky z-40 top-[-56px] lg:top-0 max-lg:flex-wrap !gap-y-0 max-lg:pb-0'
          : ''
      }`}
      style={{
        background: 'var(--bg)',
        borderColor: 'var(--border)',
      }}
    >
      <Link to="/" className="shrink-0" aria-label="ESA home">
        {/* The mark is designed for its background (#198): swap it with the
            resolved theme and, while a season is live, with that season's kit
            mark (#324) — the Cube here, since the Emblem's kit minimum is 80px
            and this slot is 40px. The homepage link stays the accessible name. */}
        <img src={navMarkSrcFor(resolved, season)} alt="ESA" width={40} height={40} />
      </Link>
      <NavLink
        to="/help"
        className={({ isActive }) =>
          `font-data font-bold text-sm tracking-wider uppercase ${isActive ? 'text-off-white' : 'text-off-white/55 hover:text-off-white'}`
        }
      >
        help
      </NavLink>
      {flags.auctions && (
        <NavLink
          to="/auctions"
          className={({ isActive }) =>
            `font-data font-bold text-sm tracking-wider uppercase ${isActive ? 'text-off-white' : 'text-off-white/55 hover:text-off-white'}`
          }
        >
          auctions
        </NavLink>
      )}
      <NavLink
        to={donatePath}
        className={({ isActive }) =>
          `font-data font-bold text-sm tracking-wider uppercase text-ink no-underline px-3 max-[374px]:px-2 py-1 rounded-sm hover:opacity-90 ${isActive ? 'opacity-80' : ''}`
        }
        style={{ background: 'var(--accent)' }}
      >
        {resume ? (
          <>
            resume {fmt(draft.amountCents)}{' '}
            {/* Heard, not shown, on phones: the whole label would wrap the links
                into a second row, and the sticky offset above counts on one. */}
            <span className="max-sm:sr-only">donation</span>
          </>
        ) : (
          'donate'
        )}
      </NavLink>
      {/* The total raised (#581): donor shell only — staff shells render this
          nav bar without the slot, so no staff page shows a total. */}
      {total}
      <div className="ml-auto flex items-center gap-4">
        <ProfileMenu donor={donor} staffKey={staffKey} onLogout={logout} />
      </div>
    </nav>
  );
}
