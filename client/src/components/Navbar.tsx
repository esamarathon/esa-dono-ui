import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getSession } from '../api/donor';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { useTheme } from '../context/ThemeContext';
import { emblemSrcFor } from '../lib/theme';
import { isSessionActive, endSession } from '../utils/authToken';
import { useDraftPledge } from '../context/DraftPledgeContext';
import ThemeSelect from './ThemeSelect';
import ThemeVariantSelect from './ThemeVariantSelect';
import UserMenu from './UserMenu';
import type { SessionDonor } from '../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function Navbar() {
  const [donor, setDonor] = useState<SessionDonor | null>(null);
  const { flags } = useFeatureFlags();
  const { resolved } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const { draft } = useDraftPledge();
  const resume = draft && !location.pathname.startsWith('/donate');
  const donatePath = draft
    ? `${draft.path}?${new URLSearchParams({
        step: draft.lastStep,
        tab: draft.tab,
        ...(draft.channelId ? { channel: draft.channelId } : {}),
      })}`
    : '/donate';

  useEffect(() => {
    const refresh = () => {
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
      className="flex items-center gap-6 px-6 py-4 border-b"
      style={{
        background: 'var(--bg)',
        borderColor: 'var(--border)',
      }}
    >
      <Link to="/" className="shrink-0" aria-label="ESA home">
        {/* The emblem is designed for its background (#198): swap it with the
            resolved theme, keeping the accessible homepage link. */}
        <img src={emblemSrcFor(resolved)} alt="ESA" width={40} height={40} />
      </Link>
      <NavLink
        to="/"
        end
        className={({ isActive }) =>
          `font-data font-bold text-sm tracking-wider uppercase ${isActive ? 'text-off-white' : 'text-off-white/55 hover:text-off-white'}`
        }
      >
        home
      </NavLink>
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
          `font-data font-bold text-sm tracking-wider uppercase text-ink no-underline px-3 py-1 rounded-sm hover:opacity-90 ${isActive ? 'opacity-80' : ''}`
        }
        style={{ background: 'var(--accent)' }}
      >
        {resume ? `resume ${fmt(draft.amountCents)} donation` : 'donate'}
      </NavLink>
      <div className="ml-auto flex items-center gap-4">
        <ThemeSelect />
        <ThemeVariantSelect />
        {donor ? (
          <UserMenu donor={donor} onLogout={logout} />
        ) : (
          <NavLink
            to="/wallet"
            className="font-data font-bold text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
          >
            login
          </NavLink>
        )}
      </div>
    </nav>
  );
}
