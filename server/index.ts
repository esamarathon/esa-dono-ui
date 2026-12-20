import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import cors from 'cors';
import webhookRouter from './routes/webhook.js';
import campaignRouter from './routes/campaign.js';
import scheduleRouter from './routes/schedule.js';
import donorRouter from './routes/donor.js';
import rewardsRouter from './routes/rewards.js';
import pollsRouter from './routes/polls.js';
import targetsRouter from './routes/targets.js';
import milestonesRouter from './routes/milestones.js';
import channelsRouter from './routes/channels.js';
import eventsRouter from './routes/events.js';
import lookupRouter from './routes/lookup.js';
import pledgeRouter from './routes/pledge.js';
import authRouter from './routes/auth.js';
import adminRouter from './routes/admin.js';
import moderatorRouter from './routes/moderator.js';
import auctionsRouter from './routes/auctions.js';
import feedbackRouter from './routes/feedback.js';
import feedRouter from './routes/feed.js';
import tiltifyRouter from './routes/tiltify.js';
import featureFlagsRouter from './routes/featureFlags.js';
import bannerRouter from './routes/banner.js';
import { startWebhookDispatcher } from './services/webhooks/dispatcher.js';
import prisma from './lib/prisma.js';
import { httpMetrics } from './middleware/httpMetrics.js';
import { metricsAuth } from './middleware/metricsAuth.js';
import { apiLimit, metricsLimit } from './middleware/rateLimit.js';
import { trustProxySetting } from './lib/trustProxy.js';
import { register } from './lib/metrics.js';
import { startMetricsRefresh } from './services/metrics.js';
import { startAuctionScheduler } from './services/auctionScheduler.js';
import { UPLOADS_DIR, ensureUploadsDir } from './lib/uploads.js';
import { tracingMiddleware } from './lib/tracing.js';
import { requestLogger } from './middleware/requestLogging.js';
import { catchAsyncErrors, errorHandler } from './lib/httpError.js';

const app = express();
const PORT = process.env.PORT || 3001;

// Behind reverse proxies (the nginx frontend, maybe more): trust TRUST_PROXY hops
// so req.ip (rate limiting) and secure-cookie detection reflect the real client.
app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));

app.use(cors());
// Trace every request (including the raw-body webhook) so donation processing
// shows up in the same trace. Mounted before express.json()/routes.
app.use(tracingMiddleware);
// Log every request (method, URL, status, response time; #3). Mounted right
// after tracing so response time covers the whole downstream pipeline —
// including the raw-body webhook — and before express.json() because it never
// reads the body (the raw-body invariant below stays intact).
app.use(requestLogger());

// MUST mount webhook BEFORE express.json()
app.use('/api/webhooks/stripe', express.raw({ type: 'application/json' }), webhookRouter);

app.use(express.json());
app.use(httpMetrics);

// Serve uploaded reward images — immutable cache headers (random uuid filenames
// make long-caching safe).  Mounted before API routes so a CDN can later front
// /api/uploads/ without any code change.
await ensureUploadsDir();
app.use(
  '/api/uploads',
  express.static(UPLOADS_DIR, {
    immutable: true,
    maxAge: '1y',
    index: false,
  }),
);

app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    await prisma.donor.count();
    res.json({ ok: true, db: true });
  } catch (err) {
    res.status(503).json({ ok: false, db: false, error: (err as Error).message });
  }
});

app.get('/api/metrics', metricsLimit, metricsAuth, async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', register.contentType);
  res.send(await register.metrics());
});

// Global per-IP limit for everything below (#140). The Stripe webhook, uploads,
// health and metrics are mounted above and are not counted.
app.use('/api', apiLimit);

// Deprecated #510 aliases: the catalog is "target" now. Pre-rename paths and
// params keep working by silent rewrite — no redirect hop, old clients and
// shared links unaffected.
const LEGACY_PATH_REWRITES: Array<[RegExp, string]> = [
  [/^\/api\/goals(?=\/|$)/, '/api/targets'],
  [/^\/api\/admin\/goals(?=\/|$)/, '/api/admin/targets'],
  [/^\/api\/moderator\/goals(?=\/|$)/, '/api/moderator/targets'],
  [/^\/api\/pledge\/default-goal\//, '/api/pledge/default-target/'],
  [/^\/api\/lookup\/goal\//, '/api/lookup/target/'],
];
app.use((req, _res, next) => {
  for (const [pattern, replacement] of LEGACY_PATH_REWRITES) {
    if (pattern.test(req.url)) {
      req.url = req.url.replace(pattern, replacement);
      break;
    }
  }
  next();
});

app.get('/api/openapi.yaml', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/x-yaml');
  res.sendFile(resolve(dirname(fileURLToPath(import.meta.url)), 'openapi.yaml'));
});

app.get('/api/docs', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html');
  res.sendFile(resolve(dirname(fileURLToPath(import.meta.url)), 'swagger.html'));
});

app.use('/api/campaign', campaignRouter);
app.use('/api/banner', bannerRouter);
app.use('/api/schedule', scheduleRouter);
app.use('/api/donor', donorRouter);
app.use('/api/rewards', rewardsRouter);
app.use('/api/polls', pollsRouter);
app.use('/api/targets', targetsRouter);
app.use('/api/milestones', milestonesRouter);
app.use('/api/channels', channelsRouter);
app.use('/api/events', eventsRouter);
app.use('/api/lookup', lookupRouter);
app.use('/api/pledge', pledgeRouter);
app.use('/api/auth', authRouter);
app.use('/api/feature-flags', featureFlagsRouter);
app.use('/api/admin', adminRouter);
app.use('/api/moderator', moderatorRouter);
app.use('/api/auctions', auctionsRouter);
app.use('/api/feedback', feedbackRouter);
app.use('/api/tiltify', tiltifyRouter);
// The Donation feed (CONTEXT.md, #118): catch-up reads for webhook consumers.
app.use('/api/feed', feedRouter);

catchAsyncErrors(app);
app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  startWebhookDispatcher();
});
startMetricsRefresh();
startAuctionScheduler();
