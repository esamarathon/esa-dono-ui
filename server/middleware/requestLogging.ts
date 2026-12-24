import pino from 'pino';
import { pinoHttp } from 'pino-http';
import type { Request, Response, RequestHandler } from 'express';

/**
 * Structured request logging (#3): one line per inbound request with method,
 * URL, status code and response time. JSON lines in production (log-aggregator
 * friendly), a concise human-readable line in development — switched by
 * `NODE_ENV`. Sensitive query values (`?token=` and friends) are redacted
 * before anything is logged; headers, cookies, bodies and Authorization values
 * are never logged. A request carried by a **Service token** (ADR-0016) logs
 * the token's id and name — never the secret.
 *
 * Response time and the finish/close handling come from pino-http: its
 * completion handler removes its own 'finish'/'close'/'error' listeners before
 * logging, so each request is logged exactly once, and a client abort ('close'
 * without 'finish') is still logged so traffic spikes stay visible. No
 * `pino-pretty` transport: the human-readable branch is formatted in-code so
 * the production image (production deps only, maybe no `NODE_ENV`) cannot crash
 * on a missing dev-only transport.
 */

/** Query-string parameter names whose values are masked in logged URLs. */
const SENSITIVE_QUERY_PARAMS = ['token', 'api_key', 'key', 'access_token', 'code'];

/** What a redacted query value is replaced with. */
export const REDACTED = '[REDACTED]';

/**
 * Rewrites a request URL so sensitive query-parameter values become
 * `[REDACTED]`. Everything else (path, other params, order, encoding) is
 * preserved byte-for-byte. Needed because pino's `redact` works on object
 * paths and cannot reach into the query string of `req.url`.
 */
export function redactUrl(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const params = url
    .slice(queryStart + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      const name = eq === -1 ? pair : pair.slice(0, eq);
      return SENSITIVE_QUERY_PARAMS.includes(name.toLowerCase()) ? `${name}=${REDACTED}` : pair;
    });
  return `${url.slice(0, queryStart + 1)}${params.join('&')}`;
}

/**
 * The development-mode line, e.g. `GET /api/x 200 12ms`. With `color` the
 * status code is ANSI-coloured (green/cyan/yellow/red for 2xx/3xx/4xx/5xx).
 */
export function formatRequestLine(
  fields: { method: string; url: string; status: number; durationMs: number },
  opts: { color?: boolean } = {},
): string {
  const { method, url, status, durationMs } = fields;
  const statusText = String(status);
  if (!opts.color) return `${method} ${url} ${statusText} ${durationMs}ms`;
  const ansi = status >= 500 ? 31 : status >= 400 ? 33 : status >= 300 ? 36 : 32;
  return `${method} ${url} \u001b[${ansi}m${statusText}\u001b[0m ${durationMs}ms`;
}

/** Whether a request URL is the health endpoint (path ignores the query). */
export function isHealthUrl(url: string): boolean {
  return url.split('?')[0] === '/api/health';
}

export interface RequestLoggerOptions {
  /** JSON lines (true) or human-readable one-liners (false). Default: `NODE_ENV === 'production'`. */
  json?: boolean;
  /** Also log `/api/health` requests. Default: `REQUEST_LOG_HEALTH` is truthy (health is NOT logged by default). */
  logHealth?: boolean;
  /** Line sink. Default: `process.stdout`. */
  write?: (line: string) => void;
  /** ANSI-colour the status code in human-readable lines. Default: stdout is a TTY. */
  color?: boolean;
}

const TRUTHY = new Set(['1', 'true', 'on', 'yes']);

function envFlag(name: string): boolean {
  return TRUTHY.has((process.env[name] ?? '').trim().toLowerCase());
}

/**
 * Which machine credential carried the request (ADR-0016): id and name only. A
 * donor session logs nothing here — that identity is the span's. Read at
 * completion: `req` is serialized before the auth middleware sets the credential.
 */
function serviceTokenFields(req: Request) {
  const credential = req.credential;
  return credential?.kind === 'service-token'
    ? { service_token: { id: credential.id, name: credential.name } }
    : {};
}

/**
 * Express middleware factory. Owns its pino logger so tests can capture output
 * via `write` instead of real stdout.
 */
export function requestLogger(options: RequestLoggerOptions = {}): RequestHandler {
  const json = options.json ?? process.env.NODE_ENV === 'production';
  const logHealth = options.logHealth ?? envFlag('REQUEST_LOG_HEALTH');
  const write = options.write ?? ((line: string) => process.stdout.write(line));
  const color = options.color ?? Boolean(process.stdout.isTTY);

  const logger = pino(
    // `level` as a label ("info") instead of a number for aggregator-friendliness.
    { formatters: { level: (label) => ({ level: label }) } },
    {
      write(line: string) {
        if (json) {
          write(line);
          return;
        }
        // Development: collapse pino's JSON record into one concise line.
        let parsed: {
          req?: { method?: string; url?: string };
          res?: { status?: number };
          responseTime?: number;
        };
        try {
          parsed = JSON.parse(line);
        } catch {
          write(line);
          return;
        }
        write(
          `${formatRequestLine(
            {
              method: parsed.req?.method ?? '?',
              url: parsed.req?.url ?? '?',
              status: parsed.res?.status ?? 0,
              durationMs: parsed.responseTime ?? 0,
            },
            { color },
          )}\n`,
        );
      },
    },
  );

  return pinoHttp<Request, Response>({
    logger,
    // Serializers get the raw Express req/res (req.ip, req.headers), not the
    // pino-std-serializers pre-serialized shape. Safe because the field set is
    // explicit below.
    wrapSerializers: false,
    autoLogging: {
      ignore: (req) => !logHealth && isHealthUrl(req.url ?? ''),
    },
    customLogLevel: (_req, res) =>
      res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    customSuccessObject: (req, _res, fields) => ({ ...fields, ...serviceTokenFields(req) }),
    customErrorObject: (req, _res, _err, fields) => ({ ...fields, ...serviceTokenFields(req) }),
    serializers: {
      // Bounded field set: never headers, cookies, bodies or Authorization.
      req(req) {
        return {
          method: req.method,
          url: redactUrl(req.url ?? ''),
          remote_ip: req.ip ?? req.socket?.remoteAddress,
          user_agent: req.headers['user-agent'],
        };
      },
      res(res) {
        return { status: res.statusCode };
      },
    },
  });
}
