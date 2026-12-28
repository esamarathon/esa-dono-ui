import { useEffect, useState } from 'react';
import adminClient from '../../api/admin';
import Card from '../../components/Card';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import { apiErrorMessage, type Channel, type Milestone } from '../../types';
import { IncentiveOwnerSelect } from '../../components/IncentiveOwnerSelect';
import { defaultOwner, ownerPayload, useStaffEvents } from '../../utils/incentiveOwner';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

interface MilestoneForm {
  title: string;
  amount_dollars: number | string;
  is_active: boolean;
  channel_id: string | null;
  event_id: string | null;
}

const EMPTY: MilestoneForm = {
  title: '',
  amount_dollars: '100.00',
  is_active: true,
  channel_id: null,
  event_id: null,
};

type MilestoneModal = 'create' | Milestone | null;

/**
 * Milestones (#499, CONTEXT.md): a named amount on the Money total of an Event or
 * of one Channel. Not an incentive: no funding of its own. Admin-only; read-only
 * once its Event has ended.
 */
export default function AdminMilestones() {
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const events = useStaffEvents(adminClient);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<MilestoneModal>(null);
  const [form, setForm] = useState<MilestoneForm>(EMPTY);
  const [error, setError] = useState('');

  const reload = () => adminClient.get('/milestones').then((r) => setMilestones(r.data));
  useEffect(() => {
    Promise.all([reload(), adminClient.get('/channels').then((r) => setChannels(r.data))]).finally(
      () => setLoading(false),
    );
  }, []);

  const eventOf = (m: Milestone) => events.find((e) => e.id === m.event_id);
  const measures = (m: Milestone) =>
    m.channel_id
      ? `channel total · ${channels.find((c) => c.id === m.channel_id)?.name ?? 'unknown channel'}`
      : `event total · ${eventOf(m)?.name ?? 'unknown event'}`;

  const openCreate = () => {
    setForm({ ...EMPTY, ...defaultOwner(events.filter((e) => !e.ended_at)) });
    setModal('create');
    setError('');
  };
  const openEdit = (m: Milestone) => {
    setForm({
      title: m.title,
      amount_dollars: (m.amount_cents / 100).toFixed(2),
      is_active: m.is_active,
      channel_id: m.channel_id ?? null,
      event_id: m.event_id,
    });
    setModal(m);
    setError('');
  };

  const handleSave = async () => {
    setError('');
    try {
      const data = {
        title: form.title,
        amount_cents: Math.round(parseFloat(String(form.amount_dollars)) * 100),
        is_active: form.is_active,
        ...ownerPayload(form),
      };
      if (modal === 'create') {
        await adminClient.post('/milestones', data);
      } else if (modal) {
        await adminClient.put(`/milestones/${modal.id}`, data);
      }
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDelete = async (m: Milestone) => {
    if (!confirm(`Delete milestone "${m.title}"? This cannot be undone.`)) return;
    try {
      await adminClient.delete(`/milestones/${m.id}`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Delete failed'));
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">milestones</h1>
        <button onClick={openCreate} className="btrl-button">
          + new milestone
        </button>
      </div>
      <p className="font-body text-sm text-off-white/55 mb-4">
        A milestone is reached when the Money total reaches its amount. An Event milestone measures
        the Event&apos;s total and is not shown under its channels.
      </p>

      {!modal && error && <p role="alert">{error}</p>}
      <div className="space-y-4">
        {milestones.map((m) => {
          const ended = !!eventOf(m)?.ended_at;
          return (
            <Card key={m.id}>
              <div className="flex max-md:flex-col justify-between items-start gap-y-3">
                <div>
                  <h2 className="font-data font-bold text-lg text-off-white">{m.title}</h2>
                  <p className="font-data text-sm text-off-white">{fmt(m.amount_cents)}</p>
                  <p className="font-data text-xs text-off-white/40">{measures(m)}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <StatusBadge active={m.is_active} />
                  </div>
                </div>
                {ended ? (
                  <span className="font-data text-xs text-off-white/40">
                    event ended · read-only
                  </span>
                ) : (
                  <div className="flex items-center gap-2 max-md:gap-x-4">
                    <button
                      onClick={() => openEdit(m)}
                      className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                    >
                      edit
                    </button>
                    <button
                      onClick={() => handleDelete(m)}
                      className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                      style={{ color: 'var(--danger-text)' }}
                    >
                      delete
                    </button>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {modal && (
        <Modal
          title={modal === 'create' ? 'new milestone' : 'edit milestone'}
          onClose={() => setModal(null)}
        >
          {(
            [
              { key: 'title', label: 'Title' },
              { key: 'amount_dollars', label: 'Amount (dollars)', type: 'number', step: '0.01' },
            ] as { key: 'title' | 'amount_dollars'; label: string; type?: string; step?: string }[]
          ).map((f) => (
            <div key={f.key} className="mb-3">
              <label
                htmlFor={`milestone_${f.key}`}
                className="block font-data font-bold text-sm mb-1 text-off-white"
              >
                {f.label}
              </label>
              <input
                id={`milestone_${f.key}`}
                type={f.type ?? 'text'}
                step={f.step}
                className="w-full px-3 py-2 text-sm"
                value={form[f.key]}
                onChange={(e) => setForm((d) => ({ ...d, [f.key]: e.target.value }))}
              />
            </div>
          ))}
          <IncentiveOwnerSelect
            channels={channels}
            events={events.filter((e) => !e.ended_at)}
            owner={form}
            fixedEventId={modal !== 'create' ? modal.event_id : undefined}
            onChange={(owner) => setForm((d) => ({ ...d, ...owner }))}
            eventOptionLabel={(event) => `event total (${event.name})`}
          />
          <div className="mb-3 flex items-center gap-2">
            <input
              type="checkbox"
              id="milestone_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="milestone_active" className="font-data text-sm text-off-white">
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
