import client from './client';
import type { Schedule } from '../types';

/** The schedule context the strip asks for: the Channel in context and the
 *  Event in context. Both are optional — the server resolves the Channel's own
 *  schedule, else the named Event's primary Channel, else (with neither) the
 *  single active Event's primary Channel. */
export interface ScheduleQuery {
  /** Channel slug: a pinned link's Channel, or the flow's Stream pick. */
  channel?: string;
  /** Event slug: its primary Channel answers when no matching Channel is named. */
  event?: string;
}

/**
 * GET /api/schedule for the "Live / Up next" strip (#148) and its donation
 * acknowledgements (#250). The server computes the result from the Channel's
 * Crew Corner timetable and the Event's recent donations; the browser never
 * calls the schedule source directly.
 */
export const getSchedule = (query: ScheduleQuery = {}): Promise<Schedule> =>
  client.get('/schedule', { params: query }).then((r) => r.data);
