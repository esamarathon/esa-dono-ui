import LoadingSpinner from '../LoadingSpinner';
import ProgressBar from '../ProgressBar';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading } from './CategorySwitcher';
import IncentiveRow, { YouLine } from './IncentiveRow';
import { fmt } from '../../utils/money';
import { isPollOpen } from '@dono/shared';
import type { DraftSelection, Poll } from '../../types';

/** How many options a closed row shows. */
const TOP_OPTIONS = 3;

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
            const options = poll.options.filter((o) => o.status !== 'REJECTED');
            return (
              <IncentiveRow
                key={poll.id}
                id={`poll-${poll.id}`}
                title={poll.title}
                picked={picks.length > 0}
                muted={!open}
                chevron="top"
                onOpen={() => onOpen(poll.id)}
              >
                <div className="flex items-center gap-2.5 mt-1.5 min-w-0">
                  <span
                    className="shrink-0 px-2.5 rounded-sm font-data text-sm"
                    style={{ background: 'var(--info-tint-strong)' }}
                  >
                    {options.length} {options.length === 1 ? 'option' : 'options'}
                  </span>
                  {picks.length > 0 ? (
                    <PollPick picks={picks} />
                  ) : (
                    <span className="truncate font-data text-sm text-off-white/70">
                      {!open
                        ? 'No longer available'
                        : poll.allow_custom_entries && 'or add your own'}
                    </span>
                  )}
                </div>
                <TopOptions options={options} />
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

/** The options with the most votes, each bar relative to the leader. The donor's
 *  own votes are not in it, so the order holds while they pick. */
function TopOptions({ options }: { options: Poll['options'] }) {
  const top = [...options].sort((a, b) => b.votes_cents - a.votes_cents).slice(0, TOP_OPTIONS);
  return (
    <ul className="grid gap-1.5 mt-2">
      {top.map((o) => (
        <li key={o.id}>
          <div className="flex justify-between gap-2 font-data text-sm">
            <span className="truncate">{o.label}</span>
            <span className="shrink-0 tabular-nums text-off-white/70">{fmt(o.votes_cents)}</span>
          </div>
          <ProgressBar slim shadowedTrack value={o.votes_cents} max={top[0]!.votes_cents} />
        </li>
      ))}
    </ul>
  );
}

/** The donor's own votes in one poll: the option, their own option, or how many. */
function PollPick({ picks }: { picks: DraftSelection[] }) {
  const total = fmt(picks.reduce((sum, i) => sum + i.amount_cents, 0));
  if (picks.length > 1) return <YouLine name={`${picks.length} options ·`} amount={total} />;
  const pick = picks[0]!;
  return (
    <YouLine
      name={pick.kind === 'POLL_CUSTOM' ? `“${pick.label ?? ''}” (your option)` : pick.label}
      amount={total}
    />
  );
}
