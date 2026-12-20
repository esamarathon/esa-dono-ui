import client from './client';
import type { LookupKind, LookupResult } from '../types';

/** The owning Event of a reward, poll, target, auction or channel id (#398). */
export const lookupOwningEvent = (kind: LookupKind, id: string): Promise<LookupResult> =>
  client.get(`/lookup/${kind}/${id}`).then((r) => r.data);
