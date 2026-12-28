import { useEffect, useState } from 'react';
import moderatorClient from '../../api/moderator';
import Card from '../../components/Card';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import ProgressBar from '../../components/ProgressBar';
import StatusBadge from '../../components/StatusBadge';
import ChannelPill from '../../components/ChannelPill';
import { AllocationSources, TargetDefaults } from '../../components/StaffAmounts';
import { useModeratorChannelFilter } from '../../context/ModeratorChannelFilterContext';
import { apiErrorMessage, type Target } from '../../types';
import { IncentiveOwnerSelect } from '../../components/IncentiveOwnerSelect';
import {
  availableOnSelected,
  defaultOwner,
  ownerLabel,
  ownerPayload,
} from '../../utils/incentiveOwner';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

interface TargetForm {
  id?: string;
  title: string;
  description: string;
  target_dollars: number | string;
  is_active: boolean;
  is_complete?: boolean;
  channel_id: string | null;
  event_id: string | null;
}

const EMPTY: TargetForm = {
  title: '',
  description: '',
  target_dollars: '',
  is_active: true,
  channel_id: null,
  event_id: null,
};

type TargetModal = 'create' | Target | null;

export default function ModeratorTargets() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<TargetModal>(null);
  const [form, setForm] = useState<TargetForm>(EMPTY);
  const [error, setError] = useState('');
  const { channels, events, selectedEventId, selectedChannelId } = useModeratorChannelFilter();

  const reload = () => moderatorClient.get('/targets').then((r) => setTargets(r.data));
  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const filteredTargets = targets.filter((g) =>
    availableOnSelected(g, { channels, events, selectedEventId, selectedChannelId }),
  );

  const openCreate = () => {
    setForm({ ...EMPTY, ...defaultOwner(events) });
    setModal('create');
    setError('');
  };
  const openEdit = (g: Target) => {
    setForm({
      ...g,
      target_dollars: (g.target_cents / 100).toFixed(2),
      channel_id: g.channel_id ?? null,
      event_id: g.event_id,
    } as TargetForm);
    setModal(g);
    setError('');
  };

  const handleSave = async () => {
    setError('');
    const data = {
      title: form.title,
      description: form.description,
      ...ownerPayload(form),
      is_active: form.is_active,
      target_cents: Math.round(parseFloat(String(form.target_dollars)) * 100),
    };
    try {
      if (modal === 'create') await moderatorClient.post('/targets', data);
      else if (modal) await moderatorClient.put(`/targets/${modal.id}`, data);
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete target?')) return;
    try {
      await moderatorClient.delete(`/targets/${id}`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Delete failed'));
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">targets</h1>
        <button onClick={openCreate} className="btrl-button">
          + new target
        </button>
      </div>

      {!modal && error && <p role="alert">{error}</p>}
      <div className="space-y-4">
        {filteredTargets.map((g) => (
          <Card key={g.id}>
            <div className="flex max-md:flex-col justify-between gap-y-3">
              <div className="flex-1 min-w-0">
                <div className="flex max-md:flex-wrap items-center gap-2 max-md:gap-y-1">
                  <h2 className="font-data font-bold text-lg text-off-white">{g.title}</h2>
                  <ChannelPill label={ownerLabel(g, channels, events)} />
                </div>
                <p className="font-data text-sm text-off-white/55">
                  {fmt(g.current_cents)} allocated / target {fmt(g.target_cents)}{' '}
                  {g.is_complete && '· complete'}
                </p>
                <div className="mt-2">
                  <StatusBadge active={g.is_active} />
                </div>
                <TargetDefaults id={g.id} channels={channels} />
                <AllocationSources row={g} />
                <ProgressBar value={g.current_cents} max={g.target_cents} animateOnChange={false} />
              </div>
              <div className="flex gap-2 max-md:gap-x-4 md:ml-4">
                <button
                  onClick={() => openEdit(g)}
                  className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                >
                  edit
                </button>
                <button
                  onClick={() => handleDelete(g.id)}
                  className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                  style={{ color: 'var(--danger-text)' }}
                >
                  delete
                </button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {modal && (
        <Modal
          title={modal === 'create' ? 'new target' : 'edit target'}
          onClose={() => setModal(null)}
        >
          {(
            [
              { key: 'title', label: 'Title' },
              { key: 'description', label: 'Description' },
            ] as { key: keyof TargetForm; label: string }[]
          ).map((f) => (
            <div key={f.key} className="mb-3">
              <label className="block font-data font-bold text-sm mb-1 text-off-white">
                {f.label}
              </label>
              <input
                className="w-full px-3 py-2 text-sm"
                value={(form[f.key] as string | number | undefined) ?? ''}
                onChange={(e) => setForm((d) => ({ ...d, [f.key]: e.target.value }))}
              />
            </div>
          ))}
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">
              target (dollars)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="w-full px-3 py-2 text-sm"
              value={form.target_dollars}
              onChange={(e) => setForm((d) => ({ ...d, target_dollars: e.target.value }))}
            />
          </div>
          <p className="font-body text-sm text-off-white/55">
            Completion is derived from allocated progress. Deactivate to close early.
          </p>
          <IncentiveOwnerSelect
            channels={channels}
            events={events}
            owner={form}
            fixedEventId={modal && modal !== 'create' ? modal.event_id : undefined}
            onChange={(owner) => setForm((d) => ({ ...d, ...owner }))}
          />
          <div className="mb-3 flex items-center gap-2">
            <input
              type="checkbox"
              id="modtarget_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="modtarget_active" className="font-data text-sm text-off-white">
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
