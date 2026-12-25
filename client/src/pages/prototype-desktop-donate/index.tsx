/**
 * PROTOTYPE — THROWAWAY (#576). Do not merge into dev/main.
 *
 * Question: what should the full-desktop main page look like once `/` opens the
 * donation flow? Variants on the existing `/` route, switched by
 * `?variant=D|D2|D3|D4` (A|B|C: round 1). The #576 decision is fixed in all (Event header, amount
 * row, a way to skip, polls/targets/rewards in three columns, slim sticky bar);
 * they disagree on everything it leaves open. D2 is the chosen one and D3 the backup (2026-12-25). D is their base:
 * the Penpot "Future UI" design plus C's header and bar, and it also covers phones.
 *
 * Selections live in memory only; Review and Skip are stubs that never call the
 * API. Data: the running server's catalog, else sample data (`?data=sample`
 * forces it, `?data=long` gives about 15 per category on Stream 1). Sample data can
 * run several Events at once: `?events=2|3`. These choices last for the browser tab, so
 * the navbar total (NavTotal.tsx) also shows on Help, Wallet and the rest;
 * `/?variant=off` ends it.
 */
import { useSearchParams } from 'react-router-dom';
import LoadingSpinner from '../../components/LoadingSpinner';
import PrototypeSwitcher from './PrototypeSwitcher';
import EventChoice from './EventChoice';
import { useProtoModel } from './model';
import { useCurrentEvent, useSite } from './site';
import { VariantA } from './VariantA';
import { VariantB } from './VariantB';
import { VariantC } from './VariantC';
import { VariantD, VariantD2, VariantD3, VariantD4 } from './VariantD';

/** Round 2. Decided 2026-12-25: D2, with D3 as the backup. D and D4 stay for history. */
const VARIANTS = [
  { key: 'D2', name: 'Chosen: slim header, long lists', Component: VariantD2 },
  { key: 'D3', name: 'Backup: amount in the bar', Component: VariantD3 },
  { key: 'D', name: 'History: base', Component: VariantD },
  { key: 'D4', name: 'History: folding cards', Component: VariantD4 },
];
/** Round 1, desktop only: out of the switcher, still reachable by URL. */
const ROUND_ONE = [
  { key: 'A', name: 'Open page, bottom bar (desktop only)', Component: VariantA },
  { key: 'B', name: 'Fixed workspace (desktop only)', Component: VariantB },
  { key: 'C', name: 'Focus column (desktop only)', Component: VariantC },
];

export default function DesktopDonatePrototype() {
  const [params] = useSearchParams();
  const { site, prefs } = useSite();
  const { current: event } = useCurrentEvent();
  const model = useProtoModel();
  const wanted = (params.get('variant') ?? prefs.variant ?? 'D2').toUpperCase();
  const current = [...VARIANTS, ...ROUND_ONE].find((v) => v.key === wanted) ?? VARIANTS[0]!;
  return (
    <>
      {model ? (
        <current.Component key={model.event.id} m={model} />
      ) : site && !event ? (
        <EventChoice />
      ) : (
        <LoadingSpinner />
      )}
      <PrototypeSwitcher
        variants={VARIANTS.includes(current) ? VARIANTS : [...ROUND_ONE, ...VARIANTS]}
        current={current.key}
        sample={site?.sample ?? false}
        action={model?.action ?? null}
      />
    </>
  );
}
