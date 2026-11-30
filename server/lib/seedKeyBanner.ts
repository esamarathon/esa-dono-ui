/**
 * Guard for the seed's API-key banner (#92).
 *
 * The banner is a public Broadcast row (`GET /api/campaign/broadcast` needs no
 * auth), so the raw moderator/admin keys must never land in it by accident.
 * The seed writes it only on an explicit opt-in (`SEED_KEY_BANNER=true`) and
 * never when the seed runs as production — the demo/reset scripts that want the
 * banner run the seed with both values set explicitly.
 */
export function shouldWriteKeyBanner(env: {
  SEED_KEY_BANNER?: string | undefined;
  NODE_ENV?: string | undefined;
}): boolean {
  return env.SEED_KEY_BANNER === 'true' && env.NODE_ENV !== 'production';
}
