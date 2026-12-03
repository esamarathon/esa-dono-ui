import type { ReactNode } from 'react';

/**
 * Staff notice shown while the `auctions` feature flag is off (#69): donors
 * cannot see auctions, but staff management stays usable. `children` follows
 * the sentence, e.g. the admin link to the feature flags page.
 */
export default function AuctionsFlagOffNotice({ children }: { children?: ReactNode }) {
  return (
    <div
      role="status"
      className="p-3 rounded-sm text-sm mb-4"
      style={{ background: 'var(--warn-tint)', borderLeft: '3px solid var(--warn)' }}
    >
      Auctions are hidden from donors while the auctions feature flag is off.
      {children && <> {children}</>}
    </div>
  );
}
