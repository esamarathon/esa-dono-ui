import { describe, expect, it } from 'vitest';
import {
  targetEligibility,
  isTargetOpen,
  isPollEnded,
  isPollOpen,
  pollEligibility,
  pollOptionEligibility,
  rewardEligibility,
} from './incentiveEligibility.js';

const channel = { id: 'stream-1', event_id: 'event-a' };
const base = { channel_id: 'stream-1', event_id: 'event-a' };
const now = new Date('2026-01-01T12:00:00Z');
const later = new Date(now.getTime() + 1);

describe('isPollEnded', () => {
  it('ends exactly at ends_at', () => {
    expect(isPollEnded(new Date(now.getTime() - 1), now)).toBe(true);
    expect(isPollEnded(now, now)).toBe(true);
    expect(isPollEnded(later, now)).toBe(false);
    expect(isPollEnded(now.toISOString(), now)).toBe(true);
    expect(isPollEnded(null, now)).toBe(false);
  });
});

describe('isTargetOpen', () => {
  it('needs active and not complete', () => {
    expect(isTargetOpen({ is_active: true, is_complete: false })).toBe(true);
    expect(isTargetOpen({ is_active: true, is_complete: true })).toBe(false);
    expect(isTargetOpen({ is_active: false, is_complete: false })).toBe(false);
  });
});

describe('isPollOpen', () => {
  it('needs active and not ended', () => {
    expect(isPollOpen({ is_active: true, ends_at: later }, now)).toBe(true);
    expect(isPollOpen({ is_active: true, ends_at: now }, now)).toBe(false);
    expect(isPollOpen({ is_active: false, ends_at: null }, now)).toBe(false);
  });
});

describe('rewardEligibility', () => {
  const reward = { ...base, is_active: true, quantity_total: 5, quantity_claimed: 2 };
  it('clamps quantity to stock', () => {
    expect(rewardEligibility(reward, channel, 10)).toEqual({ ok: true, quantity: 3 });
    expect(rewardEligibility(reward, channel, 2)).toEqual({ ok: true, quantity: 2 });
    expect(rewardEligibility({ ...reward, quantity_total: null }, channel, 9)).toEqual({
      ok: true,
      quantity: 9,
    });
  });
  it('accounts for stock reserved by earlier items', () => {
    expect(rewardEligibility(reward, channel, 3, 2)).toEqual({ ok: true, quantity: 1 });
    expect(rewardEligibility(reward, channel, 1, 3)).toEqual({ ok: false, reason: 'sold_out' });
  });
  it('is sold out at exactly zero stock', () => {
    expect(rewardEligibility({ ...reward, quantity_claimed: 5 }, channel)).toEqual({
      ok: false,
      reason: 'sold_out',
    });
    expect(rewardEligibility({ ...reward, quantity_claimed: 9 }, channel).ok).toBe(false);
  });
  it('rejects inactive and out-of-scope rewards', () => {
    expect(rewardEligibility({ ...reward, is_active: false }, channel)).toEqual({
      ok: false,
      reason: 'inactive',
    });
    expect(rewardEligibility({ ...reward, channel_id: 'stream-2' }, channel)).toEqual({
      ok: false,
      reason: 'out_of_scope',
    });
  });
});

describe('targetEligibility', () => {
  const target = { ...base, is_active: true, is_complete: false };
  it('accepts an open target, including a shared one of the same Event', () => {
    expect(targetEligibility(target, channel).ok).toBe(true);
    expect(targetEligibility({ ...target, channel_id: null }, channel).ok).toBe(true);
  });
  it('rejects inactive, completed and other-Event shared targets (ADR-0012)', () => {
    expect(targetEligibility({ ...target, is_active: false }, channel)).toEqual({
      ok: false,
      reason: 'inactive',
    });
    expect(targetEligibility({ ...target, is_complete: true }, channel)).toEqual({
      ok: false,
      reason: 'complete',
    });
    expect(
      targetEligibility({ ...target, channel_id: null, event_id: 'event-b' }, channel),
    ).toEqual({
      ok: false,
      reason: 'out_of_scope',
    });
  });
  it('undefined scope skips the check; null admits only shared incentives', () => {
    expect(targetEligibility({ ...target, channel_id: 'other' }, undefined).ok).toBe(true);
    expect(targetEligibility(target, null)).toEqual({ ok: false, reason: 'out_of_scope' });
    expect(targetEligibility({ ...target, channel_id: null }, null).ok).toBe(true);
  });
});

describe('pollEligibility', () => {
  const poll = { ...base, is_active: true, ends_at: null, allow_custom_entries: false };
  it('is open without ends_at and before it, ended at ends_at', () => {
    expect(pollEligibility(poll, channel, now).ok).toBe(true);
    expect(pollEligibility({ ...poll, ends_at: later }, channel, now).ok).toBe(true);
    expect(pollEligibility({ ...poll, ends_at: now }, channel, now)).toEqual({
      ok: false,
      reason: 'ended',
    });
  });
  it('rejects inactive and other-Event shared polls', () => {
    expect(pollEligibility({ ...poll, is_active: false }, channel, now)).toEqual({
      ok: false,
      reason: 'inactive',
    });
    expect(
      pollEligibility({ ...poll, channel_id: null, event_id: 'event-b' }, channel, now),
    ).toEqual({ ok: false, reason: 'out_of_scope' });
  });
  it('requires write-ins only when asked, reporting that before the end time', () => {
    expect(pollEligibility(poll, channel, now, { customEntry: true })).toEqual({
      ok: false,
      reason: 'custom_entries_closed',
    });
    expect(pollEligibility({ ...poll, ends_at: now }, channel, now, { customEntry: true })).toEqual(
      { ok: false, reason: 'custom_entries_closed' },
    );
    const open = { ...poll, allow_custom_entries: true };
    expect(pollEligibility(open, channel, now, { customEntry: true }).ok).toBe(true);
  });
});

describe('pollOptionEligibility', () => {
  it('rejects REJECTED options and options of another poll', () => {
    expect(pollOptionEligibility({ poll_id: 'p', status: 'ACTIVE' }, 'p').ok).toBe(true);
    expect(pollOptionEligibility({ poll_id: 'p', status: 'PENDING_APPROVAL' }, 'p').ok).toBe(true);
    expect(pollOptionEligibility({ poll_id: 'p', status: 'REJECTED' }, 'p')).toEqual({
      ok: false,
      reason: 'rejected',
    });
    expect(pollOptionEligibility({ poll_id: 'q', status: 'ACTIVE' }, 'p')).toEqual({
      ok: false,
      reason: 'wrong_poll',
    });
  });
});
