import client from './client';

/** One Event's money total, integer cents (`GET /api/campaign?event=<slug>`). */
export const getEventTotal = (eventSlug: string): Promise<number> =>
  client
    .get('/campaign', { params: { event: eventSlug } })
    .then((r) => r.data.total_raised_cents as number);
