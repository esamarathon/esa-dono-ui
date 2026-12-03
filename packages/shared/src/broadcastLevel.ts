/**
 * Canonical broadcast banner levels (#106). `Broadcast.level` is a nullable
 * String because SQLite has no enums; `null` means the default banner style,
 * so use `BroadcastLevel | null` where a level can be absent.
 */
export const BROADCAST_LEVELS = ['INFO', 'WARNING', 'CRITICAL'] as const;

export type BroadcastLevel = (typeof BROADCAST_LEVELS)[number];

/** Maximum broadcast banner message length, enforced by the API and the moderator form (#98). */
export const BANNER_MESSAGE_MAX = 500;
