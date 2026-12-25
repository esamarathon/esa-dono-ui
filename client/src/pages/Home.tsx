import { lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { emblemSrcFor } from '../lib/theme';
import { prototypeOn } from './prototype-desktop-donate/gate';

/**
 * Static homepage identity (#148): the public aggregate total, target bar and
 * "% of target" retired with GET /api/campaign (the stream overlay owns the
 * public fundraising display). The name and description moved here from the
 * retired server stub (server/routes/campaign.ts).
 */
const CAMPAIGN_NAME = 'ESA Charity Marathon';
const CAMPAIGN_DESCRIPTION =
  'A charity speedrunning stream raising money for a great cause. Watch runners tackle games at incredible speeds while supporting charity!';

// PROTOTYPE — THROWAWAY (#576): `/?variant=D|D2|D3|D4`, dev builds only.
const DesktopDonatePrototype = import.meta.env.DEV
  ? lazy(() => import('./prototype-desktop-donate'))
  : null;

export default function Home() {
  const { resolved, season } = useTheme();
  const [params] = useSearchParams();

  if (DesktopDonatePrototype && prototypeOn(params.toString()))
    return (
      <Suspense fallback={null}>
        <DesktopDonatePrototype />
      </Suspense>
    );

  return (
    <div className="max-w-3xl mx-auto p-8">
      <div className="text-center mb-8">
        <p className="font-mono text-sm font-bold tracking-[0.35em] uppercase text-d-yellow mb-2">
          European Speedrunner Assembly
        </p>
        <h1 className="font-display text-5xl uppercase text-off-white mb-2">{CAMPAIGN_NAME}</h1>
      </div>
      <p className="text-off-white/55 mb-6 text-center font-body text-sm">{CAMPAIGN_DESCRIPTION}</p>
      {/* Sized to the column, and matched to the background like the navbar's
          (#198); a live season swaps in that season's kit mark (#324). Outside
          the provider it falls back to the dark emblem. */}
      <img
        src={emblemSrcFor(resolved, season)}
        alt="ESA emblem"
        className="w-full max-w-sm mb-6 rounded-sm mx-auto"
      />
      <div className="btrl-panel p-6 text-center">
        {/* Primary CTA — incentive cart wizard */}
        <Link
          to="/donate"
          className="inline-block w-full text-center font-display text-2xl tracking-wide uppercase text-black no-underline py-4 px-6 rounded-sm transition-opacity hover:opacity-90"
          style={{ background: 'var(--accent)' }}
        >
          Donate now
        </Link>
      </div>
    </div>
  );
}
