import { Fragment } from 'react';
import { fmt } from '../utils/money';
import type { EventTotal } from '../types';

/**
 * Staff summary block: lifetime money total and donation count per Event, with
 * each Channel beneath its Event when the stats carry the per-Channel breakdown
 * (admin `event_totals`; moderator stats omit it). Inactive Events stay
 * listed — this is staff history. Money only; incentive totals are never money.
 */
export default function EventTotals({ totals }: { totals: EventTotal[] }) {
  if (!totals.length) return null;
  const byChannel = totals.some((e) => e.channels);
  return (
    <section>
      <h2 className="font-display text-2xl uppercase mb-3">Money by Event</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              {[byChannel ? 'Event / Channel' : 'Event', 'Money raised', 'Donations'].map((h) => (
                <th key={h} className="text-left p-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {totals.map((e) => (
              <Fragment key={e.id}>
                <tr className="border-t border-off-white/10">
                  <th className="p-3 text-left">{e.name}</th>
                  <td className="text-d-yellow">{fmt(e.money_cents)}</td>
                  <td>{e.donations}</td>
                </tr>
                {(e.channels ?? []).map((c) => (
                  <tr key={c.id} className="border-t border-off-white/10">
                    <th className="p-3 text-left pl-6 font-normal">{c.name}</th>
                    <td className="text-d-yellow">{fmt(c.money_cents)}</td>
                    <td>{c.donations}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
