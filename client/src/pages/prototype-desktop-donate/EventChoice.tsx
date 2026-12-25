// PROTOTYPE — THROWAWAY (#576). Main page while several Events run and none is chosen.
import { money } from './model';
import { chooseEvent, useSite } from './site';

export default function EventChoice() {
  const { site } = useSite();
  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="font-display text-4xl leading-none mb-5">Choose an event to donate to</h1>
      <div className="flex flex-col gap-4">
        {site?.events.map((e) => (
          <button
            key={e.id}
            className="btrl-panel p-4 text-left flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
            onClick={() => chooseEvent(e.id)}
          >
            <span>
              <span className="block font-display text-2xl leading-tight">{e.name}</span>
              <span className="block font-body text-sm">
                For {e.charity} · {e.channels.length}{' '}
                {e.channels.length === 1 ? 'stream' : 'streams'}
              </span>
            </span>
            {e.raisedCents !== null && (
              <span className="font-body text-sm">
                <strong className="font-display text-3xl leading-none text-d-yellow">
                  {money(e.raisedCents)}
                </strong>{' '}
                raised
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
