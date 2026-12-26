import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { planPledge, type PledgePlan, type PledgeSelection } from '@dono/shared';
import PledgeReview from '../../src/components/PledgeReview';

/** Review facts for a $10 donation with one $2 poll pick and no target pick. */
function planned(overrides: {
  auto_opt_out?: { poll: boolean; target: boolean };
  selections?: readonly PledgeSelection[];
  pledge_amount_cents?: number;
}): PledgePlan {
  const selections = overrides.selections ?? [
    {
      kind: 'POLL_VOTE' as const,
      target_id: 'o1',
      poll_id: 'p1',
      amount_cents: 200,
      insertion_order: 0,
      variant_id: null,
    },
  ];
  return planPledge({
    pledge_amount_cents: overrides.pledge_amount_cents ?? 1000,
    available_wallet_cents: null,
    auto_opt_out: overrides.auto_opt_out,
    selections,
  });
}

const defaultTarget = { id: 'g1', title: 'Glitch run' };
const defaultTargetChain = [{ id: 'g1', title: 'Glitch run', remaining_cents: 5000 }];

describe('PledgeReview auto-allocation opt-out (#516)', () => {
  it('shows one ✕ per category with accessible names, and labels the automatic target row', () => {
    const onAutoOptOutChange = vi.fn();
    render(
      <PledgeReview
        plan={planned({
          selections: [
            {
              kind: 'POLL_VOTE',
              target_id: 'o1',
              poll_id: 'p1',
              amount_cents: 200,
              insertion_order: 0,
              variant_id: null,
            },
            {
              kind: 'POLL_VOTE',
              target_id: 'o2',
              poll_id: 'p1',
              amount_cents: 300,
              insertion_order: 1,
              variant_id: null,
            },
          ],
        })}
        defaultTarget={defaultTarget}
        defaultTargetChain={defaultTargetChain}
        onAutoOptOutChange={onAutoOptOutChange}
      />,
    );
    // One ✕ for the category of topped-up poll picks (two rows, one ✕ — never
    // one per row), one for the automatic target row.
    const polls = screen.getByRole('button', {
      name: 'Remove the money added automatically to your polls',
    });
    const targets = screen.getByRole('button', {
      name: 'Remove the money added automatically to your targets',
    });
    expect(
      screen.getAllByRole('button', { name: /Remove the money added automatically/ }),
    ).toHaveLength(2);
    // The automatic target row is labelled "(auto-assigned)".
    expect(screen.getByTestId('review-auto-target-row')).toHaveTextContent('(auto-assigned)');
    fireEvent.click(polls);
    expect(onAutoOptOutChange).toHaveBeenCalledWith('poll', true);
    fireEvent.click(targets);
    expect(onAutoOptOutChange).toHaveBeenCalledWith('target', true);
  });

  it('after ✕ keeps showing the removed amount with an undo, and the other category is untouched', () => {
    const onAutoOptOutChange = vi.fn();
    render(
      <PledgeReview
        plan={planned({ auto_opt_out: { poll: true, target: false } })}
        defaultTarget={defaultTarget}
        defaultTargetChain={defaultTargetChain}
        onAutoOptOutChange={onAutoOptOutChange}
      />,
    );
    // The poll rows keep exactly the typed amount; no split bar, no top-up.
    expect(screen.getByTestId('review-row-total')).toHaveTextContent('$2.00');
    expect(screen.queryByTestId('review-row-split')).not.toBeInTheDocument();
    // The removed amount stays visible with an undo; it never says where it goes.
    const removed = screen.getByTestId('review-auto-removed-poll');
    expect(removed).toHaveTextContent('Removed $8.00 that was added automatically.');
    expect(removed.textContent).not.toMatch(/unused|moderator|wallet/i);
    // The polls ✕ is gone; the targets ✕ is unaffected.
    expect(
      screen.queryByRole('button', { name: 'Remove the money added automatically to your polls' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Remove the money added automatically to your targets' }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Undo: restore the money added automatically to your polls',
      }),
    );
    expect(onAutoOptOutChange).toHaveBeenCalledWith('poll', false);
  });

  it('with no target picked and targets removed, shows no target receives money and keeps the undo', () => {
    const onAutoOptOutChange = vi.fn();
    render(
      <PledgeReview
        plan={planned({ auto_opt_out: { poll: false, target: true } })}
        defaultTarget={defaultTarget}
        defaultTargetChain={defaultTargetChain}
        onAutoOptOutChange={onAutoOptOutChange}
      />,
    );
    // No target line at all after the removal — and no explanation of the money.
    expect(screen.queryByTestId('review-target-line')).not.toBeInTheDocument();
    const removed = screen.getByTestId('review-auto-removed-target');
    expect(removed).toHaveTextContent('Removed $10.00 that was added automatically.');
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Undo: restore the money added automatically to your targets',
      }),
    );
    expect(onAutoOptOutChange).toHaveBeenCalledWith('target', false);
  });

  it('read-only shows no ✕ and no undo, and hides the generic target line when targets are removed', () => {
    const generic = { auto_opt_out: { poll: false, target: false } };
    const { unmount } = render(<PledgeReview plan={planned(generic)} readOnly />);
    expect(screen.getByTestId('review-target-line')).toHaveTextContent(
      /Your donation also helps fund this stream.s targets\./,
    );
    expect(screen.queryByRole('button', { name: /Remove the money/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
    unmount();
    render(
      <PledgeReview plan={planned({ auto_opt_out: { poll: false, target: true } })} readOnly />,
    );
    expect(screen.queryByTestId('review-target-line')).not.toBeInTheDocument();
  });

  it('after the target ✕ the capped-target note never says the excess goes to other targets', () => {
    render(
      <PledgeReview
        plan={planned({
          auto_opt_out: { poll: true, target: true },
          selections: [
            {
              kind: 'TARGET',
              target_id: 'g1',
              amount_cents: 1000,
              insertion_order: 0,
              variant_id: null,
            },
          ],
        })}
        defaultTarget={defaultTarget}
        defaultTargetChain={defaultTargetChain}
        targetRemaining={{ g1: 300 }}
        onAutoOptOutChange={vi.fn()}
      />,
    );
    // The target needs less than the donor typed: the excess reaches no other
    // target and the review does not say that it does.
    expect(screen.getByTestId('review-cap-note')).toHaveTextContent('It only needs $3.00 more.');
    expect(screen.getByTestId('review-cap-note')).not.toHaveTextContent(/goes to other targets/);
  });
});
