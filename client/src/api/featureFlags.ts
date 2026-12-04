import type { PublicFeatureFlagName } from '@dono/shared';
import client from './client';

/** Fixed public flag shape served by `GET /api/feature-flags` (#93). */
export type PublicFeatureFlags = Record<PublicFeatureFlagName, boolean>;

export async function getFeatureFlags(): Promise<PublicFeatureFlags> {
  const response = await client.get('/feature-flags');
  return response.data;
}
