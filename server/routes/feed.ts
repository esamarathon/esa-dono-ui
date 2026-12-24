import { Router } from 'express';
import { FEED_SCOPE } from '@dono/shared';
import { handle, httpError } from '../lib/httpError.js';
import { feedAuth } from '../middleware/feedAuth.js';
import { feedLimit } from '../middleware/rateLimit.js';
import { requireScope } from '../middleware/requireScope.js';
import { decodeCursor, listDonationFeed, type FeedCursor } from '../services/webhooks/feed.js';

/**
 * The Donation feed (CONTEXT.md), mounted at /api/feed: a consumer's surface for
 * **catch-up** after missed webhook messages (issue #118). Read-only, on its own
 * credential — the operational `key_feed_<FEED_API_KEY>` or a Service token
 * carrying `feed:read` (ADR-0004 scheme, ADR-0016) — and its own rate
 * limit; the global `/api` limit still applies. Outside the Tiltify namespace on
 * purpose: the Tiltify-compatible surface is legacy and being deprecated.
 */
const router = Router();

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

router.get(
  '/donations',
  feedLimit,
  feedAuth,
  requireScope(FEED_SCOPE),
  handle('[feed]', async (req, res) => {
    // `native` is the default: the Tiltify payload format is legacy (#118).
    const format = String(req.query.format ?? 'native').toLowerCase();
    if (format !== 'native' && format !== 'tiltify')
      throw httpError(400, 'format must be native or tiltify');

    const limit = Number(req.query.limit ?? DEFAULT_LIMIT);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
      throw httpError(400, `limit must be an integer between 1 and ${MAX_LIMIT}`);

    const rawCursor = req.query.cursor === undefined ? null : String(req.query.cursor);
    const cursor = rawCursor === null ? null : decodeCursor(rawCursor);
    if (rawCursor !== null && !cursor) throw httpError(400, 'cursor is not a feed cursor');

    const rawSince = req.query.since === undefined ? null : String(req.query.since);
    let since: Date | null = null;
    if (rawSince !== null) {
      since = new Date(rawSince);
      if (Number.isNaN(since.getTime()))
        throw httpError(400, 'since must be an ISO 8601 timestamp');
    }

    // A first scan states where it starts, so no window is ever silently chosen
    // for the caller. A `cursor` continues a scan and `since` only starts one.
    const position: FeedCursor | null = cursor
      ? cursor
      : since
        ? { c: since.toISOString(), i: '' }
        : null;
    if (!position) throw httpError(400, 'since is required on a first call');

    const page = await listDonationFeed({ position, limit, format });
    res.json({ ...page, server_time: new Date().toISOString() });
  }),
);

export default router;
