import client from './client';
import type { DraftSelection, PledgeResult, Pledge } from '../types';
import type { AutoOptOut, PledgePlan } from '@dono/shared';

export interface CreatePledgeInput {
  email?: string;
  comment?: string;
  display_name?: string;
  channel_id: string;
  pledge_amount_cents: number;
  draft_id: string;
  plan: PledgePlan;
  /** Per-category auto-allocation opt-out (#516); must match the shown plan. */
  auto_opt_out?: AutoOptOut;
  items: Array<
    Pick<
      DraftSelection,
      | 'kind'
      | 'target_id'
      | 'amount_cents'
      | 'quantity'
      | 'insertion_order'
      | 'poll_id'
      | 'variant_id'
      | 'data'
    >
  >;
}
// Path values are encoded: the pledge token can come from the page URL, and a raw
// `../` in it would send the request to another API route.
export const createPledge = (data: CreatePledgeInput): Promise<PledgeResult> =>
  client.post('/pledge', data).then((r) => r.data);
export const getPledge = (token: string): Promise<Pledge> =>
  client.get(`/pledge/${encodeURIComponent(token)}`).then((r) => r.data);
/** Reconciliation never establishes authentication. */
export const reconcilePledge = (token: string): Promise<Pledge> =>
  client.post(`/pledge/${encodeURIComponent(token)}/reconcile`).then((r) => r.data);
export const cancelPledge = (token: string): Promise<Pledge> =>
  client.post(`/pledge/${encodeURIComponent(token)}/cancel`).then((r) => r.data);
export const continuePledge = (token: string): Promise<Pledge> =>
  client.post(`/pledge/${encodeURIComponent(token)}/continue`).then((r) => r.data);
export interface DefaultTargetPreview {
  target: { id: string; title: string } | null;
  /** The next targets that would take target-Pool money, in order (#201 preview). */
  chain: Array<{ id: string; title: string; remaining_cents: number }>;
}
/** Read-only live default-target chain. Rechecked at fulfillment, not a reservation. */
export const getDefaultTargetPreview = (channelId: string): Promise<DefaultTargetPreview> =>
  client.get(`/pledge/default-target/${encodeURIComponent(channelId)}`).then((r) => r.data);
