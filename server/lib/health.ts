import prisma from './prisma.js';

const CACHE_MS = 5_000;

let cached: { at: number; result: Promise<boolean> } | null = null;

async function probe(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (err) {
    console.error('[health] database check failed:', err);
    return false;
  }
}

/**
 * Whether the database answers. `/api/health` is public and has no rate limit, so
 * concurrent and repeated calls share one constant-cost query for CACHE_MS.
 */
export function databaseIsUp(): Promise<boolean> {
  if (!cached || Date.now() - cached.at >= CACHE_MS) cached = { at: Date.now(), result: probe() };
  return cached.result;
}
