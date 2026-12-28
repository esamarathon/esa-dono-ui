import { useEffect, useState } from 'react';
import adminClient, { refundTarget, getReversalPreview } from '../../api/admin';
import Card from '../../components/Card';
import Modal from '../../components/Modal';
import ProgressBar from '../../components/ProgressBar';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import { AllocationSources, TargetDefaults } from '../../components/StaffAmounts';
import { reversalText } from '../../utils/money';
import { apiErrorMessage, type Target, type Channel } from '../../types';
import { IncentiveOwnerSelect } from '../../components/IncentiveOwnerSelect';
import { defaultOwner, ownerLabel, ownerPayload, useStaffEvents } from '../../utils/incentiveOwner';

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
  current_cents?: number;
  channel_id: string | null;
  event_id: string | null;
}

const EMPTY: TargetForm = {
  title: '',
  description: '',
  target_dollars: '10.00',
  is_active: true,
  channel_id: null,
  event_id: null,
};

type TargetModal = 'create' | Target | null;

export default function AdminTargets() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const events = useStaffEvents(adminClient);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<TargetModal>(null);
  const [form, setForm] = useState<TargetForm>(EMPTY);
  const [error, setError] = useState('');

  const reload = () => adminClient.get('/targets').then((r) => setTargets(r.data));
  useEffect(() => {
    Promise.all([reload(), adminClient.get('/channels').then((r) => setChannels(r.data))]).finally(
      () => setLoading(false),
    );
  }, []);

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
    try {
      const data = {
        title: form.title,
        description: form.description,
        ...ownerPayload(form),
        is_active: form.is_active,
        target_cents: Math.round(parseFloat(String(form.target_dollars)) * 100),
      };
      if (modal === 'create') {
        await adminClient.post('/targets', data);
      } else if (modal) {
        await adminClient.put(`/targets/${modal.id}`, data);
      }
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const preview = await getReversalPreview(`/targets/${id}/reversal-preview`);
      if (
        !confirm(
          `Reverse contributions and deactivate target? History stays. This cannot be undone. Server preview:\n${reversalText(preview)}`,
        )
      )
        return;
      await adminClient.delete(`/targets/${id}`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Remove failed'));
    }
  };

  const handleRefund = async (id: string, title: string) => {
    try {
      const preview = await getReversalPreview(`/targets/${id}/reversal-preview`);
      if (
        !confirm(
          `Reverse all contributions to "${title}"? Server preview:\n${reversalText(preview)}`,
        )
      )
        return;
      const result = await refundTarget(id);
      alert(
        `Reversed ${result.refunded_count} contribution(s), allocated ${fmt(result.refunded_cents)}.`,
      );
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Refund failed'));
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
        {targets.map((g) => (
          <Card key={g.id}>
            <div className="flex max-md:flex-col justify-between items-start gap-y-2 mb-2">
              <div>
                <h2 className="font-data font-bold text-lg text-off-white">{g.title}</h2>
                {g.description && (
                  <p className="font-body text-sm text-off-white/55">{g.description}</p>
                )}
                <p className="font-data text-xs text-off-white/40">
                  channel: {ownerLabel(g, channels, events)}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <StatusBadge active={g.is_active} />
                  {g.is_complete && (
                    <span
                      className="font-data text-xs font-bold px-2 py-0.5 rounded-sm"
                      style={{ background: 'var(--ok-tint)', color: 'var(--ok-text)' }}
                    >
                      complete
                    </span>
                  )}
                </div>
              </div>
              <div className="flex max-md:flex-wrap items-center gap-2 max-md:gap-x-4">
                <button
                  onClick={() => openEdit(g)}
                  className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                >
                  edit
                </button>
                <button
                  onClick={() => handleRefund(g.id, g.title)}
                  className="max-md:text-left font-mono text-sm tracking-wider uppercase hover:text-off-white"
                  style={{ color: 'var(--accent-text)' }}
                >
                  reverse contributions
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
            <TargetDefaults id={g.id} channels={channels} />
            <AllocationSources row={g} />
            <ProgressBar value={g.current_cents} max={g.target_cents} animateOnChange={false} />
            <div className="flex justify-between font-data text-sm text-off-white/55 mt-1">
              <span>{fmt(g.current_cents)} allocated</span>
              <span>{fmt(g.target_cents)}</span>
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
              { key: 'target_dollars', label: 'Target (dollars)', type: 'number', step: '0.01' },
            ] as { key: keyof TargetForm; label: string; type?: string; step?: string }[]
          ).map((f) => (
            <div key={f.key} className="mb-3">
              <label className="block font-data font-bold text-sm mb-1 text-off-white">
                {f.label}
              </label>
              <input
                type={f.type ?? 'text'}
                step={f.step}
                className="w-full px-3 py-2 text-sm"
                value={(form[f.key] as string | number | undefined) ?? ''}
                onChange={(e) => setForm((d) => ({ ...d, [f.key]: e.target.value }))}
              />
            </div>
          ))}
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
              id="target_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="target_active" className="font-data text-sm text-off-white">
              active
            </label>
          </div>
          <p className="font-body text-sm text-off-white/55">
            Completion is derived from allocated progress. Deactivate to close early.
          </p>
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
