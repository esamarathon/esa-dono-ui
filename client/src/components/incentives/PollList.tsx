import LoadingSpinner from '../LoadingSpinner';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading } from './CategorySwitcher';
import IncentiveRow, { YouLine } from './IncentiveRow';
import { fmt } from '../../utils/money';
import { isPollOpen } from '@dono/shared';
import type { DraftSelection, Poll } from '../../types';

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
            const count = poll.options.filter((o) => o.status !== 'REJECTED').length;
            return (
              <IncentiveRow
                key={poll.id}
                id={`poll-${poll.id}`}
                title={poll.title}
                picked={picks.length > 0}
                muted={!open}
                onOpen={() => onOpen(poll.id)}
              >
                <div className="flex items-center gap-2.5 mt-1.5 min-w-0">
                  <span
                    className="shrink-0 px-2.5 rounded-sm font-data text-sm"
                    style={{ background: 'var(--info-tint-strong)' }}
                  >
                    {count} {count === 1 ? 'option' : 'options'}
                  </span>
                  {picks.length > 0 ? (
                    <PollPick picks={picks} />
                  ) : (
                    <span className="truncate font-data text-sm text-off-white/70">
                      {open ? pollSummary(poll) : 'No longer available'}
                    </span>
                  )}
                </div>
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

/** "BIRD leading · or add your own". */
function pollSummary(poll: Poll) {
  const leader = poll.options
    .filter((o) => o.status !== 'REJECTED')
    .reduce<Poll['options'][number] | null>(
      (best, o) => (o.votes_cents > (best?.votes_cents ?? 0) ? o : best),
      null,
    );
  return [leader && `${leader.label} leading`, poll.allow_custom_entries && 'or add your own']
    .filter(Boolean)
    .join(' · ');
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
