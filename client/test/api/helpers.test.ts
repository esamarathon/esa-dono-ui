import { describe, it, expect, vi, beforeEach } from 'vitest';
import { planPledge } from '@dono/shared';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../src/api/client', () => ({
  default: { get: mocks.get, post: mocks.post },
}));

import { getOAuthProviders } from '../../src/api/auth';
import { getSchedule } from '../../src/api/schedule';
import { getChannels } from '../../src/api/channels';
import { getPublicEvents, getPublicEvent } from '../../src/api/events';
import { getDonor, getSession, requestToken } from '../../src/api/donor';
import { getTargets } from '../../src/api/targets';
import { getPolls } from '../../src/api/polls';
import { getRewards } from '../../src/api/rewards';
import {
  cancelPledge,
  continuePledge,
  createPledge,
  getDefaultTargetPreview,
  getPledge,
  reconcilePledge,
} from '../../src/api/pledge';
import { getAuctions, getAuction, placeBid } from '../../src/api/auctions';

describe('public API helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getOAuthProviders returns the providers payload', async () => {
    mocks.get.mockResolvedValue({ data: { providers: ['google'] } });
    await expect(getOAuthProviders()).resolves.toEqual({ providers: ['google'] });
    expect(mocks.get).toHaveBeenCalledWith('/auth/providers');
  });

  it('getSchedule returns the computed schedule without a channel by default', async () => {
    const payload = { live: { game: 'Celeste', players: 'TGH' }, next: null };
    mocks.get.mockResolvedValue({ data: payload });
    await expect(getSchedule()).resolves.toEqual(payload);
    expect(mocks.get).toHaveBeenCalledWith('/schedule', { params: {} });
  });

  it('getSchedule passes the Channel and Event in context as query params', async () => {
    mocks.get.mockResolvedValue({ data: { live: null, next: null } });
    await expect(getSchedule({ channel: 'stream-1', event: 'winter-2027' })).resolves.toEqual({
      live: null,
      next: null,
    });
    expect(mocks.get).toHaveBeenCalledWith('/schedule', {
      params: { channel: 'stream-1', event: 'winter-2027' },
    });
  });

  it('getChannels returns the channels array', async () => {
    mocks.get.mockResolvedValue({ data: [{ id: 'c1' }] });
    await expect(getChannels()).resolves.toEqual([{ id: 'c1' }]);
    expect(mocks.get).toHaveBeenCalledWith('/channels');
  });

  it('getPublicEvents returns the active events array', async () => {
    mocks.get.mockResolvedValue({ data: [{ id: 'e1', slug: 'marathon' }] });
    await expect(getPublicEvents()).resolves.toEqual([{ id: 'e1', slug: 'marathon' }]);
    expect(mocks.get).toHaveBeenCalledWith('/events');
  });

  it('getPublicEvent fetches one event by slug', async () => {
    mocks.get.mockResolvedValue({ data: { id: 'e1', slug: 'marathon', channels: [] } });
    await expect(getPublicEvent('marathon')).resolves.toEqual({
      id: 'e1',
      slug: 'marathon',
      channels: [],
    });
    expect(mocks.get).toHaveBeenCalledWith('/events/marathon');
  });

  it('keeps a crafted pledge token inside its own path segment', async () => {
    mocks.get.mockResolvedValue({ data: {} });
    mocks.post.mockResolvedValue({ data: {} });
    const crafted = '../admin/targets/t1/refund?';
    const encoded = '..%2Fadmin%2Ftargets%2Ft1%2Frefund%3F';

    await getPledge(crafted);
    expect(mocks.get).toHaveBeenLastCalledWith(`/pledge/${encoded}`);
    await getDefaultTargetPreview(crafted);
    expect(mocks.get).toHaveBeenLastCalledWith(`/pledge/default-target/${encoded}`);
    await reconcilePledge(crafted);
    expect(mocks.post).toHaveBeenLastCalledWith(`/pledge/${encoded}/reconcile`);
    await cancelPledge(crafted);
    expect(mocks.post).toHaveBeenLastCalledWith(`/pledge/${encoded}/cancel`);
    await continuePledge(crafted);
    expect(mocks.post).toHaveBeenLastCalledWith(`/pledge/${encoded}/continue`);
  });

  it('getDonor returns the wallet payload', async () => {
    mocks.get.mockResolvedValue({ data: { email: 'a@b.c' } });
    await expect(getDonor()).resolves.toEqual({ email: 'a@b.c' });
    expect(mocks.get).toHaveBeenCalledWith('/donor');
  });

  it('getSession returns the session probe payload', async () => {
    mocks.get.mockResolvedValue({ data: { authenticated: false } });
    await expect(getSession()).resolves.toEqual({ authenticated: false });
    expect(mocks.get).toHaveBeenCalledWith('/auth/session');
  });

  it('requestToken posts the email', async () => {
    mocks.post.mockResolvedValue({ data: { success: true } });
    await expect(requestToken('a@b.c')).resolves.toEqual({ success: true });
    expect(mocks.post).toHaveBeenCalledWith('/auth/request-token', { email: 'a@b.c' });
  });

  it('getTargets returns the targets array', async () => {
    mocks.get.mockResolvedValue({ data: [] });
    await expect(getTargets()).resolves.toEqual([]);
    expect(mocks.get).toHaveBeenCalledWith('/targets');
  });

  it('getPolls returns the polls array', async () => {
    mocks.get.mockResolvedValue({ data: [] });
    await expect(getPolls()).resolves.toEqual([]);
    expect(mocks.get).toHaveBeenCalledWith('/polls');
  });

  it('getRewards returns the rewards array', async () => {
    mocks.get.mockResolvedValue({ data: [] });
    await expect(getRewards()).resolves.toEqual([]);
    expect(mocks.get).toHaveBeenCalledWith('/rewards');
  });

  it('createPledge posts the confirmed pooled plan and stable draft id', async () => {
    mocks.post.mockResolvedValue({ data: { pledge_token: 'tok', pledge_amount_cents: 1000 } });
    const input = {
      email: 'a@b.com',
      channel_id: 'c1',
      draft_id: 'stable',
      pledge_amount_cents: 1000,
      plan: planPledge({ pledge_amount_cents: 1000, selections: [], available_wallet_cents: null }),
      items: [],
    };
    await expect(createPledge(input)).resolves.toEqual({
      pledge_token: 'tok',
      pledge_amount_cents: 1000,
    });
    expect(mocks.post).toHaveBeenCalledWith('/pledge', input);
  });

  it('getPledge returns the pledge status', async () => {
    mocks.get.mockResolvedValue({ data: { status: 'OPEN', total_cents: 500 } });
    await expect(getPledge('tok123')).resolves.toEqual({ status: 'OPEN', total_cents: 500 });
    expect(mocks.get).toHaveBeenCalledWith('/pledge/tok123');
  });

  it('getAuctions returns the auctions array with no params by default', async () => {
    mocks.get.mockResolvedValue({ data: [] });
    await expect(getAuctions()).resolves.toEqual([]);
    expect(mocks.get).toHaveBeenCalledWith('/auctions', { params: {} });
  });

  it('getAuctions passes channel_id as a query param when provided', async () => {
    mocks.get.mockResolvedValue({ data: [{ id: 'a1' }] });
    await expect(getAuctions('c1')).resolves.toEqual([{ id: 'a1' }]);
    expect(mocks.get).toHaveBeenCalledWith('/auctions', { params: { channel_id: 'c1' } });
  });

  it('getAuction returns a single auction by id', async () => {
    mocks.get.mockResolvedValue({ data: { id: 'a1', title: 'Guitar' } });
    await expect(getAuction('a1')).resolves.toEqual({ id: 'a1', title: 'Guitar' });
    expect(mocks.get).toHaveBeenCalledWith('/auctions/a1');
  });

  it('placeBid posts the bid amount', async () => {
    mocks.post.mockResolvedValue({ data: { success: true } });
    await expect(placeBid('a1', 1500)).resolves.toEqual({ success: true });
    expect(mocks.post).toHaveBeenCalledWith('/auctions/a1/bid', { amount_cents: 1500 });
  });
});
