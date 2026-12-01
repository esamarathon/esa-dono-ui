import client from './client';

/** Fixed public flag shape served by `GET /api/feature-flags` (#93). */
export interface PublicFeatureFlags {
  auctions: boolean;
  feedback: boolean;
}

export async function getFeatureFlags(): Promise<PublicFeatureFlags> {
  const response = await client.get('/feature-flags');
  return response.data;
}
