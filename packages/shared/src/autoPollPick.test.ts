import { describe, expect, it } from 'vitest';
import { planAutoPollPick, type AutoPickOption, type AutoPickPoll } from './autoPollPick.js';

const NOW = new Date('2026-06-01T12:00:00Z');
const channel = { id: 'c1', event_id: 'e1' };

function option(id: string, votes_cents: number, status = 'ACTIVE'): AutoPickOption {
  return { id, label: `Option ${id}`, votes_cents, status };
}

function poll(overrides: Partial<AutoPickPoll> & { id: string }): AutoPickPoll {
  return {
    title: `Poll ${overrides.id}`,
    is_active: true,
    ends_at: '2026-06-01T13:00:00Z',
    channel_id: null,
    event_id: 'e1',
    allow_custom_entries: false,
    options: [option('a', 500), option('b', 0)],
    ...overrides,
  };
}

const BASE = {
  pledge_amount_cents: 1000,
  has_poll_selection: false,
  comment_present: false,
  flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': false },
  polls: [poll({ id: 'p1' })],
  channel,
  now: NOW,
};

describe('planAutoPollPick (#585)', () => {
  it('ties the leader with the fewest-votes ACTIVE option and names it', () => {
    expect(planAutoPollPick(BASE)).toEqual({
      poll_id: 'p1',
      option_id: 'b',
      amount_cents: 500,
      label: 'Option b',
      poll_title: 'Poll p1',
    });
  });

  it('does nothing while auto-poll-pick is off, even with auto-poll-pick-with-comment on', () => {
    expect(
      planAutoPollPick({
        ...BASE,
        flags: { 'auto-poll-pick': false, 'auto-poll-pick-with-comment': true },
      }),
    ).toBeNull();
  });

  it('runs on a commented donation only with auto-poll-pick-with-comment', () => {
    expect(planAutoPollPick({ ...BASE, comment_present: true })).toBeNull();
    expect(
      planAutoPollPick({
        ...BASE,
        comment_present: true,
        flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': true },
      }),
    ).toMatchObject({ option_id: 'b', amount_cents: 500 });
  });

  it('never runs when the donor picked a poll selection', () => {
    expect(planAutoPollPick({ ...BASE, has_poll_selection: true })).toBeNull();
  });

  it('picks the open poll with the soonest ends_at and skips polls without one', () => {
    const later = poll({
      id: 'later',
      ends_at: '2026-06-01T15:00:00Z',
      options: [option('x', 900), option('y', 0)],
    });
    const never = poll({ id: 'never', ends_at: null, options: [option('x', 900), option('y', 0)] });
    expect(planAutoPollPick({ ...BASE, polls: [later, never, ...BASE.polls] })).toMatchObject({
      poll_id: 'p1',
    });
    expect(planAutoPollPick({ ...BASE, polls: [never] })).toBeNull();
  });

  it('breaks an ends_at tie deterministically, whatever the input order', () => {
    const first = poll({ id: 'aaa', options: [option('x', 900), option('y', 0)] });
    const second = poll({ id: 'bbb', options: [option('x', 900), option('y', 0)] });
    const forward = planAutoPollPick({ ...BASE, polls: [first, second] });
    const backward = planAutoPollPick({ ...BASE, polls: [second, first] });
    expect(forward).toEqual(backward);
    expect(forward).toMatchObject({ poll_id: 'aaa' });
  });

  it('tries only one poll: an already-tied poll is never replaced by a later one', () => {
    const tied = poll({
      id: 'tied',
      ends_at: '2026-06-01T12:30:00Z',
      options: [option('a', 100), option('b', 100)],
    });
    const open = poll({ id: 'open', ends_at: '2026-06-01T13:30:00Z' });
    expect(planAutoPollPick({ ...BASE, polls: [open, tied] })).toBeNull();
  });

  it('gives a fewest-votes tie to the first listed option, whatever the input order', () => {
    const options = [option('z', 100), option('m', 0), option('a', 0)];
    const pick = planAutoPollPick({ ...BASE, polls: [poll({ id: 'p1', options })] });
    expect(pick).toMatchObject({ option_id: 'a' });
    expect(
      planAutoPollPick({ ...BASE, polls: [poll({ id: 'p1', options: [...options].reverse() })] }),
    ).toEqual(pick);
  });

  it('picks nothing when the options are already tied, including no votes and one option', () => {
    expect(
      planAutoPollPick({
        ...BASE,
        polls: [poll({ id: 'p1', options: [option('a', 0), option('b', 0)] })],
      }),
    ).toBeNull();
    expect(
      planAutoPollPick({ ...BASE, polls: [poll({ id: 'p1', options: [option('a', 250)] })] }),
    ).toBeNull();
  });

  it('leaves money past the tie unused, caps at the Pool, and exempts a gap under $1', () => {
    expect(
      planAutoPollPick({
        ...BASE,
        polls: [poll({ id: 'p1', options: [option('a', 650), option('b', 600)] })],
      }),
    ).toMatchObject({ amount_cents: 50 });
    expect(planAutoPollPick({ ...BASE, pledge_amount_cents: 300 })).toMatchObject({
      amount_cents: 300,
    });
  });

  it('never picks a non-ACTIVE option and skips a poll without ACTIVE options', () => {
    expect(
      planAutoPollPick({
        ...BASE,
        polls: [
          poll({
            id: 'p1',
            options: [
              option('a', 900),
              option('b', 500),
              option('c', 0, 'PENDING_APPROVAL'),
              option('d', 0, 'REJECTED'),
            ],
          }),
        ],
      }),
    ).toMatchObject({ option_id: 'b', amount_cents: 400 });
    expect(
      planAutoPollPick({
        ...BASE,
        polls: [poll({ id: 'p1', options: [option('a', 0, 'REJECTED')] })],
      }),
    ).toBeNull();
  });

  it('only considers open, in-scope polls of the donation', () => {
    expect(
      planAutoPollPick({
        ...BASE,
        polls: [
          poll({ id: 'off', is_active: false }),
          poll({ id: 'ended', ends_at: '2026-06-01T11:00:00Z' }),
          poll({ id: 'foreign', channel_id: 'other-channel' }),
          poll({ id: 'other-event', event_id: 'e2' }),
        ],
      }),
    ).toBeNull();
    expect(
      planAutoPollPick({ ...BASE, polls: [poll({ id: 'own', channel_id: 'c1' })] }),
    ).toMatchObject({ poll_id: 'own' });
  });
});
