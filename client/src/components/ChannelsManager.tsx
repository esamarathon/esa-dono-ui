import { useCallback, useEffect, useState } from 'react';
import type { AxiosInstance } from 'axios';
import Card from './Card';
import Modal from './Modal';
import LoadingSpinner from './LoadingSpinner';
import StatusBadge from './StatusBadge';
import ShareLinkButton from './ShareLinkButton';
import { apiErrorMessage, type Channel, type Event, type Target } from '../types';
import { fmt } from '../utils/money';

interface ChannelForm {
  id?: string;
  name: string;
  slug: string;
  event_id: string;
  is_active: boolean;
  schedule_slug: string;
  schedule_stream_id: string;
  default_targets: string[];
}

const EMPTY: ChannelForm = {
  name: '',
  slug: '',
  event_id: '',
  is_active: true,
  schedule_slug: '',
  schedule_stream_id: '',
  default_targets: [],
};

const SLUG_HELP =
  'Changing a slug breaks overlay bindings and published links, so it is blocked while active.';
const SCHEDULE_HELP =
  'Optional. The Crew Corner event slug (for example esa2026) behind the Live / Up next strip on the donation site.';
const STREAM_HELP =
  'Optional. The Crew Corner stream id to show on this channel; empty shows the event\u2019s first stream.';

type ChannelModal = 'create' | Channel | null;

/**
 * Channel management, shared by the admin and moderator pages (same API under
 * `/api/admin` and `/api/moderator`, see server routes/identityRoutes.ts).
 */
export default function ChannelsManager({ client }: { client: AxiosInstance }) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<ChannelModal>(null);
  const [form, setForm] = useState<ChannelForm>(EMPTY);
  const [error, setError] = useState('');

  const reload = useCallback(
    () =>
      Promise.all([
        client.get('/channels').then((r) => setChannels(r.data)),
        client.get('/events').then((r) => setEvents(r.data)),
        client.get('/targets').then((r) => setTargets(r.data)),
      ]).then(() => undefined),
    [client],
  );
  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, [reload]);

  const openCreate = () => {
    setForm(EMPTY);
    setModal('create');
    setError('');
  };
  const openEdit = (s: Channel) => {
    setForm({
      id: s.id,
      name: s.name,
      slug: s.slug,
      event_id: s.event_id,
      is_active: s.is_active,
      schedule_slug: s.schedule_slug ?? '',
      schedule_stream_id: s.schedule_stream_id != null ? String(s.schedule_stream_id) : '',
      default_targets: s.default_targets ?? [],
    });
    setModal(s);
    setError('');
  };

  const handleSave = async () => {
    setError('');
    const payload = {
      name: form.name,
      ...(form.slug ? { slug: form.slug } : {}),
      ...(form.event_id ? { event_id: form.event_id } : {}),
      is_active: form.is_active,
      schedule_slug: form.schedule_slug.trim(),
      schedule_stream_id: form.schedule_stream_id.trim(),
      ...(modal !== 'create' ? { default_targets: form.default_targets } : {}),
    };
    try {
      if (modal === 'create') await client.post('/channels', payload);
      else if (modal) await client.put(`/channels/${modal.id}`, payload);
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDeactivate = async (id: string) => {
    if (!confirm('Deactivate this channel? Existing incentives/donations keep referencing it.'))
      return;
    await client.delete(`/channels/${id}`);
    await reload();
  };

  const eventName = (id: string) => events.find((e) => e.id === id)?.name ?? '—';
  const eligible = (g: Target | undefined) => !!g?.is_active && !g.is_complete;
  const recipient = form.default_targets.find((id) => eligible(targets.find((g) => g.id === id)));
  const move = (index: number, delta: number) =>
    setForm((f) => {
      const ids = [...f.default_targets];
      [ids[index], ids[index + delta]] = [ids[index + delta]!, ids[index]!];
      return { ...f, default_targets: ids };
    });

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">channels</h1>
        <button onClick={openCreate} className="btrl-button">
          + new channel
        </button>
      </div>

      <p className="font-body text-sm text-off-white/55 mb-6">
        Every donation is routed to exactly one channel. Rewards, polls, and targets can be tied to
        a specific channel or shared by every channel of one event. Deactivating a channel hides it
        from the /donate picker without deleting its history.
      </p>

      <div className="space-y-3">
        {channels.map((s) => {
          const eventSlug = events.find((e) => e.id === s.event_id)?.slug;
          return (
            <Card key={s.id}>
              <div className="flex max-md:flex-col justify-between items-center max-md:items-start gap-y-3">
                <div>
                  <h2 className="font-data font-bold text-lg text-off-white">{s.name}</h2>
                  <p className="font-mono text-xs text-off-white/55 mt-1">
                    slug: {s.slug} &middot; event: {eventName(s.event_id)}
                  </p>
                  <div className="mt-2">
                    <StatusBadge active={s.is_active} />
                    {s.has_eligible_default === false && (
                      <span className="font-mono text-xs ml-2">no eligible default target</span>
                    )}
                    <p className="font-body text-sm text-off-white/55">
                      Current target-Pool recipient: {s.default_target?.title ?? 'none'}
                    </p>
                  </div>
                </div>
                <div className="flex max-md:flex-wrap items-center gap-2 max-md:gap-x-4">
                  {eventSlug && (
                    <ShareLinkButton
                      path={`/donate/${eventSlug}/${s.slug}`}
                      label={`Copy a link to donate to ${s.name}`}
                    />
                  )}
                  <button
                    onClick={() => openEdit(s)}
                    className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                  >
                    edit
                  </button>
                  {s.is_active && (
                    <button
                      onClick={() => handleDeactivate(s.id)}
                      className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                      style={{ color: 'var(--danger-text)' }}
                    >
                      deactivate
                    </button>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
        {channels.length === 0 && (
          <p className="font-body text-sm text-off-white/55">No channels yet.</p>
        )}
      </div>

      {modal && (
        <Modal
          title={modal === 'create' ? 'new channel' : 'edit channel'}
          onClose={() => setModal(null)}
        >
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">name</label>
            <input
              className="w-full px-3 py-2 text-sm"
              value={form.name}
              onChange={(e) => setForm((d) => ({ ...d, name: e.target.value }))}
            />
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">slug</label>
            <input
              className="w-full px-3 py-2 text-sm"
              placeholder="derived from the name"
              disabled={modal !== 'create' && modal.is_active}
              value={form.slug}
              onChange={(e) => setForm((d) => ({ ...d, slug: e.target.value }))}
            />
            <p className="font-body text-sm text-off-white/55 mt-1">{SLUG_HELP}</p>
          </div>
          <div className="mb-3">
            <label
              htmlFor="channel_schedule_slug"
              className="block font-data font-bold text-sm mb-1 text-off-white"
            >
              Schedule event slug
            </label>
            <input
              id="channel_schedule_slug"
              className="w-full px-3 py-2 text-sm"
              placeholder="esa2026"
              value={form.schedule_slug}
              onChange={(e) => setForm((d) => ({ ...d, schedule_slug: e.target.value }))}
            />
            <p className="font-body text-sm text-off-white/55 mt-1">{SCHEDULE_HELP}</p>
          </div>
          <div className="mb-3">
            <label
              htmlFor="channel_schedule_stream_id"
              className="block font-data font-bold text-sm mb-1 text-off-white"
            >
              Schedule stream id
            </label>
            <input
              id="channel_schedule_stream_id"
              className="w-full px-3 py-2 text-sm"
              placeholder="empty = the event's first stream"
              value={form.schedule_stream_id}
              onChange={(e) => setForm((d) => ({ ...d, schedule_stream_id: e.target.value }))}
            />
            <p className="font-body text-sm text-off-white/55 mt-1">{STREAM_HELP}</p>
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">event</label>
            <select
              className="w-full px-3 py-2 text-sm"
              value={form.event_id}
              onChange={(e) => setForm((d) => ({ ...d, event_id: e.target.value }))}
            >
              {modal === 'create' && (
                <option value="">— the only event (required if there are several) —</option>
              )}
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>
          {modal !== 'create' && (
            <section className="mb-4 space-y-2">
              <h3 className="font-display text-xl">Default target list</h3>
              <ol>
                {form.default_targets.map((id, index) => {
                  const target = targets.find((g) => g.id === id);
                  return (
                    <li key={id} className="btrl-panel p-2 font-body text-sm space-y-1">
                      <span>{target?.title ?? id}</span>
                      <p>
                        {eligible(target)
                          ? 'open'
                          : target?.is_complete
                            ? 'complete'
                            : 'inactive / unavailable'}{' '}
                        · allocated {fmt(target?.current_cents ?? 0)} / target{' '}
                        {fmt(target?.target_cents ?? 0)}
                      </p>
                      {recipient === id && <p>receives target-Pool money now</p>}
                      <div className="flex gap-3">
                        <button
                          disabled={index === 0}
                          aria-label={`Move ${target?.title ?? id} up`}
                          onClick={() => move(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          disabled={index === form.default_targets.length - 1}
                          aria-label={`Move ${target?.title ?? id} down`}
                          onClick={() => move(index, 1)}
                        >
                          ↓
                        </button>
                        <button
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              default_targets: f.default_targets.filter((entry) => entry !== id),
                            }))
                          }
                        >
                          remove from list
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <select
                className="max-w-full"
                aria-label="Add target"
                value=""
                onChange={(e) => {
                  if (e.target.value)
                    setForm((f) => ({
                      ...f,
                      default_targets: [...f.default_targets, e.target.value],
                    }));
                }}
              >
                <option value="">Add target…</option>
                {targets
                  .filter(
                    (g) =>
                      eligible(g) &&
                      (g.channel_id == null || g.channel_id === form.id) &&
                      !form.default_targets.includes(g.id),
                  )
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
              </select>
              {!recipient && (
                <p role="note">
                  No eligible list entry. Automatic fallback now:{' '}
                  {modal.fallback_target?.title ?? 'none'}. The live recipient is checked again at
                  payment completion.
                </p>
              )}
            </section>
          )}
          <div className="mb-3 flex items-center gap-2">
            <input
              type="checkbox"
              id="channel_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="channel_active" className="font-data text-sm text-off-white">
              active
            </label>
          </div>
          {error && (
            <p className="text-sm mb-2" style={{ color: 'var(--danger-text)' }}>
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => setModal(null)} className="btrl-button btrl-button-outline">
              cancel
            </button>
            <button onClick={handleSave} className="btrl-button">
              save
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
