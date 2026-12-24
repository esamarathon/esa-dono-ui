/**
 * Service tokens (ADR-0016, CONTEXT.md § Credentials and permissions): named,
 * scoped, revocable machine credentials. A **Scope** is `<surface>:<resource>`;
 * the surface prefix is structural, not cosmetic — a scope of one surface never
 * grants another surface's route, which is what keeps the moderator/admin donor
 * email boundary unblurable by a permission name. Scopes are immutable after
 * issue and there are no wildcards (ADR-0016).
 */

export const SERVICE_TOKEN_SCOPES = [
  // Admin surface — donor email lives here and nowhere else.
  'admin:donors',
  'admin:donations',
  'admin:claims',
  'admin:payment-refunds',
  'admin:pledges',
  'admin:events',
  'admin:channels',
  'admin:milestones',
  'admin:targets',
  'admin:polls',
  'admin:rewards',
  'admin:auctions',
  'admin:auction-wins',
  'admin:blocked-words',
  'admin:destinations',
  'admin:feedback',
  'admin:feature-flags',
  'admin:stats',
  'admin:simulate-donation',
  // Moderator surface (CONTEXT.md: never donor email).
  'moderator:donations',
  'moderator:claims',
  'moderator:events',
  'moderator:channels',
  'moderator:polls',
  'moderator:targets',
  'moderator:rewards',
  'moderator:auctions',
  'moderator:milestones',
  'moderator:unused-pool-money',
  'moderator:banner',
  'moderator:uploads',
  'moderator:stats',
  // Standalone read surfaces.
  'feed:read',
  'metrics:read',
] as const;

export type ServiceTokenScope = (typeof SERVICE_TOKEN_SCOPES)[number];

/** The Donation feed's one scope (CONTEXT.md: the Donation feed). */
export const FEED_SCOPE: ServiceTokenScope = 'feed:read';

/** `GET /api/metrics`'s one scope. */
export const METRICS_SCOPE: ServiceTokenScope = 'metrics:read';

export function isServiceTokenScope(value: unknown): value is ServiceTokenScope {
  return typeof value === 'string' && (SERVICE_TOKEN_SCOPES as readonly string[]).includes(value);
}

/** The safe projection of a Service token: everything but the secret. */
export interface ServiceToken {
  id: string;
  name: string;
  scopes: ServiceTokenScope[];
  /** Null = no expiry. */
  expires_at: string | null;
  /** Plain audit label: the creating admin donor's email, or `admin` for the operational key. */
  created_by: string;
  created_at: string;
  /** At most one write per minute per token. */
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

/**
 * Create and rotate disclose the secret once, on top of the safe shape. The
 * value is the whole wire credential `svc_<id>_<secret>`, ready to send as
 * `Authorization: Bearer <value>`.
 */
export interface ServiceTokenWithSecret extends ServiceToken {
  secret: string;
}
