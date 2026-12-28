import { useEffect, useState } from 'react';
import moderatorClient from '../../api/moderator';
import Card from '../../components/Card';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import ChannelPill from '../../components/ChannelPill';
import { useModeratorChannelFilter } from '../../context/ModeratorChannelFilterContext';
import RewardForm, { type RewardWritePayload } from '../../components/RewardForm';
import { apiErrorMessage, type Reward } from '../../types';
import { availableOnSelected, ownerLabel } from '../../utils/incentiveOwner';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

type RewardModal = 'create' | Reward | null;

export default function ModeratorRewards() {
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<RewardModal>(null);
  const { channels, events, selectedEventId, selectedChannelId } = useModeratorChannelFilter();

  const reload = () => moderatorClient.get('/rewards').then((r) => setRewards(r.data));
  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const filteredRewards = rewards.filter((r) =>
    availableOnSelected(r, { channels, events, selectedEventId, selectedChannelId }),
  );

  const upload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const { data } = await moderatorClient.post('/uploads', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data.url as string;
  };

  const save = async (data: RewardWritePayload) => {
    if (modal === 'create') await moderatorClient.post('/rewards', data);
    else if (modal) await moderatorClient.put(`/rewards/${modal.id}`, data);
    await reload();
    setModal(null);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete reward?')) return;
    try {
      await moderatorClient.delete(`/rewards/${id}`);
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

      <div className="space-y-4">
        {filteredRewards.map((r) => (
          <Card key={r.id}>
            <div className="flex max-md:flex-col justify-between gap-y-3">
              <div className="flex gap-3">
                {r.image_url && (
                  <img
                    src={r.image_url}
                    alt={r.title}
                    className="w-16 h-16 object-cover rounded-sm shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <div className="flex max-md:flex-wrap items-center gap-2">
                    <h2 className="font-data font-bold text-lg text-off-white">{r.title}</h2>
                    <ChannelPill label={ownerLabel(r, channels, events)} />
                  </div>
                  <p className="font-data text-sm text-off-white/55">
                    {r.type} &middot; current price {fmt(r.cost_cents)}
                  </p>
                  <p className="font-data text-sm text-off-white/55">
                    {r.live_count ?? r.quantity_claimed} claimed · {fmt(r.allocated_cents ?? 0)}{' '}
                    allocated
                  </p>
                  {r.quantity_total !== null && (
                    <p className="font-data text-sm text-off-white/55">
                      {r.quantity_claimed}/{r.quantity_total} claimed
                    </p>
                  )}
                  <div className="mt-2">
                    <StatusBadge active={r.is_active} />
                  </div>
                </div>
              </div>
              <div className="flex gap-2 max-md:gap-x-4">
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
              </div>
            </div>
          </Card>
        ))}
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
            upload={upload}
            onSave={save}
            onCancel={() => setModal(null)}
          />
        </Modal>
      )}
    </div>
  );
}
