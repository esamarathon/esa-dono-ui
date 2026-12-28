import LoadingSpinner from '../LoadingSpinner';
import { BarGain, useBarGain } from '../BarGain';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading } from './CategorySwitcher';
import IncentiveRow from './IncentiveRow';
import { useShuffle } from './useShuffle';
import { fmt } from '../../utils/money';
import { isPollOpen } from '@dono/shared';
import type { DraftSelection, Poll } from '../../types';

/** How many options a closed row shows. */
const SHOWN_OPTIONS = 3;
const NOTE = 'font-data text-sm leading-5 text-off-white/70';

export default function PollList({ onOpen }: { onOpen: (id: string) => void }) {
  const { polls, loading, selections } = useDraftPledge();
  return (
    // Full column height, so the sticky heading stays to the end of the page
    // beside a longer column.
    <div className="lg:h-full">
      <CategoryHeading category="poll" />
      {loading ? (
        <LoadingSpinner />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {polls.map((poll) => {
            const picks = selections.filter(
              (i) => i.poll_id === poll.id && (i.kind === 'POLL_VOTE' || i.kind === 'POLL_CUSTOM'),
            );
            const open = isPollOpen({ is_active: poll.is_active !== false, ends_at: poll.ends_at });
            const { shown, leader, more } = rowOptions(poll, picks);
            const note =
              open &&
              [more > 0 && `+${more} more`, poll.allow_custom_entries && 'add your own']
                .filter(Boolean)
                .join(' · ');
            return (
              <IncentiveRow
                key={poll.id}
                id={`poll-${poll.id}`}
                title={poll.title}
                picked={picks.length > 0}
                muted={!open}
                chart={
                  <div className="w-[48%] shrink-0">
                    <OptionBars options={shown} leader={leader} />
                    {note && <p className={`${NOTE} mt-1.5`}>{note}</p>}
                  </div>
                }
                onOpen={() => onOpen(poll.id)}
              >
                {!open && <p className={NOTE}>Closed</p>}
              </IncentiveRow>
            );
          })}
          {polls.length === 0 && (
            <p className="font-body text-sm text-off-white/55">No active polls.</p>
          )}
        </div>
      )}
    </div>
  );
}

interface RowOption {
  id: string;
  label: string;
  votes: number;
  /** What the donor put on it. */
  pick?: number;
}

/**
 * The options a closed row shows: the three with the most votes. The donor's
 * picks always show: they take the place of the last ones when they are not among
 * the three, and more than three picks share the last bar. The order is by live
 * votes, so it holds while the donor picks; the bars include the picks, as in the
 * dialog.
 */
function rowOptions(poll: Poll, picks: DraftSelection[]) {
  const byVotes = (a: RowOption, b: RowOption) => b.votes - a.votes;
  const writeIn = picks.find((i) => i.kind === 'POLL_CUSTOM');
  const all: RowOption[] = poll.options
    .filter((o) => o.status !== 'REJECTED')
    .map((o) => ({
      id: o.id,
      label: o.label,
      votes: o.votes_cents,
      pick: picks.find((i) => i.kind === 'POLL_VOTE' && i.target_id === o.id)?.amount_cents,
    }));
  if (writeIn)
    all.push({
      id: 'own-option',
      label: `“${writeIn.label ?? ''}”`,
      votes: 0,
      pick: writeIn.amount_cents,
    });
  all.sort(byVotes);
  const leader = Math.max(0, ...all.map((o) => o.votes + (o.pick ?? 0)));
  const picked = all.filter((o) => o.pick);
  if (picked.length > SHOWN_OPTIONS) {
    const shown = picked.slice(0, SHOWN_OPTIONS - 1);
    const rest = picked.slice(SHOWN_OPTIONS - 1);
    shown.push({
      id: 'more-picks',
      label: `${rest.length} more`,
      votes: 0,
      pick: rest.reduce((sum, o) => sum + o.pick!, 0),
    });
    return { shown, leader, more: all.length - picked.length };
  }
  const shown = [...picked, ...all.filter((o) => !o.pick)].slice(0, SHOWN_OPTIONS).sort(byVotes);
  return { shown, leader, more: all.length - shown.length };
}

/** The options as a stack: each one's name above its bar, which is relative to the leader.
 *  The donor's picks are gold, with their amount and a gold end on the bar. When live votes
 *  change the order, the options glide to their new places. */
function OptionBars({ options, leader }: { options: RowOption[]; leader: number }) {
  const list = useShuffle<HTMLUListElement>();
  return (
    <ul ref={list} className="grid grid-cols-1 gap-2 font-data text-base leading-5">
      {options.map((o) => (
        <li key={o.id} data-shuffle={o.id}>
          <div
            className={`flex justify-between gap-1.5 whitespace-nowrap ${
              o.pick ? 'font-bold text-d-yellow' : 'text-off-white'
            }`}
          >
            <span className="truncate">
              {o.pick && <span aria-hidden="true">✓ </span>}
              {o.pick && <span className="sr-only">You:</span>}
              {o.label}
            </span>
            {o.pick && <span className="tabular-nums">{fmt(o.pick)}</span>}
            {o.id !== 'more-picks' && <span className="sr-only">{fmt(o.votes)} so far</span>}
          </div>
          <OptionBar votes={o.votes} pick={o.pick} leader={leader} />
        </li>
      ))}
    </ul>
  );
}

/** It slides to a new width and shows a live gain like `ProgressBar` does. */
function OptionBar({ votes, pick, leader }: { votes: number; pick?: number; leader: number }) {
  const gain = useBarGain(votes);
  const pct = (cents: number) => (leader > 0 ? Math.min(100, (cents / leader) * 100) : 0);
  return (
    <div className="relative mt-0.5">
      <div
        className="relative h-1.5 rounded-sm overflow-hidden outline outline-1 outline-[var(--bar-edge)]"
        style={{ background: 'var(--well)' }}
      >
        <span
          data-testid="progress-fill"
          data-shuffle-bar
          className="absolute inset-y-0 left-0 transition-all duration-700 ease-out"
          style={{
            background: 'var(--grad)',
            boxShadow: 'inset -1px 0 var(--bar-edge)',
            width: `${pct(votes)}%`,
          }}
        />
        {!!pick && (
          // Never too thin to see: a small vote on a big poll still shows.
          <span
            data-testid="progress-preview"
            data-shuffle-bar
            className="absolute inset-y-0 min-w-[3px] transition-all duration-700 ease-out animate-preview-pulse-strong"
            style={{
              background: 'var(--accent)',
              left: `min(${pct(votes)}%, 100% - 3px)`,
              width: `${Math.min(pct(pick), 100 - pct(votes))}%`,
            }}
          />
        )}
      </div>
      {gain && <BarGain gain={gain} pct={pct(votes)} />}
    </div>
  );
}
