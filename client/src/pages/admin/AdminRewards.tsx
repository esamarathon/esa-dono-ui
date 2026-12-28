import { useEffect, useState } from 'react';
import adminClient, { uploadRewardImage } from '../../api/admin';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import RewardForm, { type RewardWritePayload } from '../../components/RewardForm';
import { apiErrorMessage, type Reward, type Channel } from '../../types';
import { ownerLabel, useStaffEvents } from '../../utils/incentiveOwner';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

type RewardModal = 'create' | Reward | null;

export default function AdminRewards() {
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const events = useStaffEvents(adminClient);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<RewardModal>(null);

  const reload = () => adminClient.get('/rewards').then((r) => setRewards(r.data));
  useEffect(() => {
    Promise.all([reload(), adminClient.get('/channels').then((r) => setChannels(r.data))]).finally(
      () => setLoading(false),
    );
  }, []);

  const save = async (data: RewardWritePayload) => {
    if (modal === 'create') await adminClient.post('/rewards', data);
    else if (modal) await adminClient.put(`/rewards/${modal.id}`, data);
    await reload();
    setModal(null);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this reward?')) return;
    try {
      await adminClient.delete(`/rewards/${id}`);
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Delete failed'));
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">rewards</h1>
        <button onClick={() => setModal('create')} className="btrl-button">
          + new reward
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ background: 'var(--row-alt)' }}>
              {[
                '',
                'title',
                'type',
                'current price',
                'claims / allocated',
                'channel',
                'active',
                'actions',
              ].map((h) => (
                <th
                  key={h}
                  className="text-left px-4 py-2 font-mono text-sm tracking-wider uppercase text-off-white/55"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rewards.map((r) => (
              <tr key={r.id} style={{ borderTop: '1px solid var(--border)' }}>
                <td className="px-4 py-2">
                  {r.image_url && (
                    <img
                      src={r.image_url}
                      alt={r.title}
                      className="w-10 h-10 object-cover rounded-sm"
                    />
                  )}
                </td>
                <td className="px-4 py-2 font-data font-bold text-off-white">{r.title}</td>
                <td className="px-4 py-2">
                  <span
                    className="font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm"
                    style={{ background: 'var(--info-tint-strong)', color: 'var(--text)' }}
                  >
                    {r.type}
                  </span>
                </td>
                <td className="px-4 py-2 font-data text-off-white">{fmt(r.cost_cents)}</td>
                <td className="px-4 py-2 font-data text-off-white/55">
                  {r.quantity_total ?? '∞'} ({r.live_count ?? r.quantity_claimed} claimed ·{' '}
                  {fmt(r.allocated_cents ?? 0)} allocated)
                </td>
                <td className="px-4 py-2 font-data text-off-white/55">
                  {ownerLabel(r, channels, events)}
                </td>
                <td className="px-4 py-2">
                  <StatusBadge active={r.is_active} />
                </td>
                <td className="px-4 py-2 flex gap-2">
                  <button
                    onClick={() => setModal(r)}
                    className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                  >
                    edit
                  </button>
                  <button
                    onClick={() => handleDelete(r.id)}
                    className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                    style={{ color: 'var(--danger-text)' }}
                  >
                    delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal
          title={modal === 'create' ? 'new reward' : 'edit reward'}
          onClose={() => setModal(null)}
        >
          <RewardForm
            key={modal === 'create' ? 'create' : modal.id}
            reward={modal === 'create' ? null : modal}
            channels={channels}
            events={events}
            upload={uploadRewardImage}
            onSave={save}
            onCancel={() => setModal(null)}
          />
        </Modal>
      )}
    </div>
  );
}
