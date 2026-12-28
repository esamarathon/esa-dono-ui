import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import adminClient, { uploadRewardImage } from '../../api/admin';
import { useFeatureFlags } from '../../context/FeatureFlagsContext';
import Card from '../../components/Card';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import AuctionsFlagOffNotice from '../../components/AuctionsFlagOffNotice';
import {
  apiErrorMessage,
  type Auction,
  type AuctionBid,
  type AuctionOffer,
  type Channel,
} from '../../types';
import { IncentiveOwnerSelect } from '../../components/IncentiveOwnerSelect';
import { defaultOwner, ownerLabel, ownerPayload, useStaffEvents } from '../../utils/incentiveOwner';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

const STATUS_STYLES: Record<string, { color: string; background: string }> = {
  OPEN: { color: 'var(--ok-text)', background: 'var(--ok-tint)' },
  SENT: { color: 'var(--accent-text)', background: 'var(--accent-tint)' },
  AWAITING_PAYMENT: { color: 'var(--accent-text)', background: 'var(--accent-tint)' },
  PAID: { color: 'var(--ok-text)', background: 'var(--ok-tint)' },
  SETTLED: { color: 'var(--ok-text)', background: 'var(--ok-tint)' },
  EXPIRED: { color: 'var(--danger-text)', background: 'var(--danger-tint)' },
  SKIPPED: { color: 'var(--danger-text)', background: 'var(--danger-tint)' },
  UNSOLD: { color: 'var(--danger-text)', background: 'var(--danger-tint)' },
  CANCELLED: { color: 'var(--danger-text)', background: 'var(--danger-tint)' },
  CLOSED: { color: 'var(--text)', background: 'var(--border)' },
};

function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] || {
    color: 'var(--text)',
    background: 'var(--border)',
  };
  return (
    <span className="font-data text-xs font-bold px-2 py-0.5 rounded-sm" style={style}>
      {status.replace(/_/g, ' ').toLowerCase()}
    </span>
  );
}

function toLocalInput(iso: string) {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

interface AuctionForm {
  id?: string;
  title: string;
  description: string;
  type: string;
  custom_type_label: string;
  image_url: string | null;
  starting_dollars: number | string;
  increment_dollars: number | string;
  ends_at_local: string;
  is_active: boolean;
  channel_id: string | null;
  event_id: string | null;
}

const EMPTY: AuctionForm = {
  title: '',
  description: '',
  type: 'PHYSICAL',
  custom_type_label: '',
  image_url: null,
  starting_dollars: '10.00',
  increment_dollars: '5.00',
  ends_at_local: '',
  is_active: true,
  channel_id: null,
  event_id: null,
};

type AuctionModalState = 'create' | Auction | null;

export default function AdminAuctions() {
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const events = useStaffEvents(adminClient);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<AuctionModalState>(null);
  const [form, setForm] = useState<AuctionForm>(EMPTY);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [offersFor, setOffersFor] = useState<Auction | null>(null);
  const [offers, setOffers] = useState<AuctionOffer[]>([]);
  const [bidsFor, setBidsFor] = useState<Auction | null>(null);
  const [bids, setBids] = useState<AuctionBid[]>([]);
  // Never gated for staff (#69/#96): management stays available while the
  // auctions flag is off; the notice below explains why donor bidding is quiet.
  const { flags, loading: flagsLoading } = useFeatureFlags();

  const reload = () => adminClient.get('/auctions').then((r) => setAuctions(r.data));
  useEffect(() => {
    Promise.all([reload(), adminClient.get('/events').then((r) => setChannels(r.data))]).finally(
      () => setLoading(false),
    );
  }, []);

  const openCreate = () => {
    setForm({ ...EMPTY, ...defaultOwner(events) });
    setModal('create');
    setError('');
    setUploadError('');
  };

  const openEdit = (a: Auction) => {
    setForm({
      ...a,
      custom_type_label: a.custom_type_label ?? '',
      image_url: a.image_url ?? null,
      starting_dollars: (a.starting_price_cents / 100).toFixed(2),
      increment_dollars: (a.min_increment_cents / 100).toFixed(2),
      ends_at_local: toLocalInput(a.ends_at),
      channel_id: a.channel_id ?? null,
      event_id: a.event_id,
    } as AuctionForm);
    setModal(a);
    setError('');
    setUploadError('');
  };

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError('');
    try {
      const url = await uploadRewardImage(file);
      setForm((d) => ({ ...d, image_url: url }));
    } catch (e) {
      setUploadError(apiErrorMessage(e, 'Upload failed'));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async () => {
    setError('');
    const data = {
      title: form.title,
      description: form.description,
      type: form.type,
      custom_type_label: form.custom_type_label,
      image_url: form.image_url,
      starting_price_cents: Math.round(parseFloat(String(form.starting_dollars)) * 100),
      min_increment_cents: Math.round(parseFloat(String(form.increment_dollars)) * 100),
      ends_at: form.ends_at_local ? new Date(form.ends_at_local).toISOString() : undefined,
      is_active: form.is_active,
      ...ownerPayload(form),
    };
    try {
      if (modal === 'create') {
        await adminClient.post('/auctions', data);
      } else if (modal) {
        await adminClient.put(`/auctions/${modal.id}`, data);
      }
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this auction? Only possible if it has no bids.')) return;
    try {
      await adminClient.delete(`/auctions/${id}`);
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Delete failed'));
    }
  };

  const runAction = async (
    id: string,
    action: 'close' | 'cancel' | 'reopen' | 'skip-offer' | 'resend-offer',
  ) => {
    try {
      await adminClient.post(`/auctions/${id}/${action}`);
      await reload();
      if (offersFor?.id === id) await openOffers({ ...offersFor });
    } catch (e) {
      alert(apiErrorMessage(e, 'Action failed'));
    }
  };

  const openOffers = async (a: Auction) => {
    setOffersFor(a);
    const { data } = await adminClient.get(`/auctions/${a.id}/offers`);
    setOffers(data);
  };

  const openBids = async (a: Auction) => {
    setBidsFor(a);
    const { data } = await adminClient.get(`/auctions/${a.id}/bids`);
    setBids(data);
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">auctions</h1>
        <button onClick={openCreate} className="btrl-button">
          + new auction
        </button>
      </div>

      {!flagsLoading && flags.auctions === false && (
        <AuctionsFlagOffNotice>
          Enable it on the{' '}
          <Link to="/admin/feature-flags" className="underline">
            feature flags page
          </Link>
          .
        </AuctionsFlagOffNotice>
      )}

      <div className="space-y-4">
        {auctions.map((a) => (
          <Card key={a.id}>
            <div className="flex max-md:flex-col justify-between items-start gap-y-3 mb-2">
              <div>
                <h2 className="font-data font-bold text-lg text-off-white">{a.title}</h2>
                <p className="font-data text-xs text-off-white/40">
                  event: {ownerLabel(a, channels, events)} · type: {a.type}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <StatusBadge status={a.status} />
                  <span className="font-data text-xs text-off-white/55">
                    ends {new Date(a.ends_at).toLocaleString()}
                  </span>
                </div>
                <p className="font-data text-sm text-off-white/55 mt-1">
                  current bid:{' '}
                  {a.current_bid_cents !== null ? fmt(a.current_bid_cents) : 'none yet'}
                </p>
              </div>
              <div className="flex flex-col items-start md:items-end gap-2">
                <div className="flex max-md:flex-wrap gap-2 max-md:gap-x-4">
                  <button
                    onClick={() => openEdit(a)}
                    className="font-mono text-sm uppercase text-d-yellow hover:text-off-white"
                  >
                    edit
                  </button>
                  {a.status !== 'OPEN' && (
                    <button
                      onClick={() => openOffers(a)}
                      className="font-mono text-sm uppercase text-d-yellow hover:text-off-white"
                    >
                      results
                    </button>
                  )}
                  <button
                    onClick={() => openBids(a)}
                    className="font-mono text-sm uppercase text-d-yellow hover:text-off-white"
                  >
                    bids
                  </button>
                  <button
                    onClick={() => handleDelete(a.id)}
                    className="font-mono text-sm uppercase hover:text-off-white"
                    style={{ color: 'var(--danger-text)' }}
                  >
                    delete
                  </button>
                </div>
                <div className="flex max-md:flex-wrap gap-2 max-md:gap-x-4">
                  {a.status === 'OPEN' && (
                    <button
                      onClick={() => runAction(a.id, 'close')}
                      className="font-mono text-xs uppercase text-off-white/70 hover:text-off-white"
                    >
                      force close
                    </button>
                  )}
                  {a.status === 'AWAITING_PAYMENT' && (
                    <>
                      <button
                        onClick={() => runAction(a.id, 'resend-offer')}
                        className="font-mono text-xs uppercase text-off-white/70 hover:text-off-white"
                      >
                        resend
                      </button>
                      <button
                        onClick={() => runAction(a.id, 'skip-offer')}
                        className="font-mono text-xs uppercase text-off-white/70 hover:text-off-white"
                      >
                        skip to next
                      </button>
                    </>
                  )}
                  {a.status === 'CANCELLED' && (
                    <button
                      onClick={() => runAction(a.id, 'reopen')}
                      className="font-mono text-xs uppercase text-off-white/70 hover:text-off-white"
                    >
                      reopen
                    </button>
                  )}
                  {!['SETTLED', 'CANCELLED'].includes(a.status) && (
                    <button
                      onClick={() => runAction(a.id, 'cancel')}
                      className="font-mono text-xs uppercase"
                      style={{ color: 'var(--danger-text)' }}
                    >
                      cancel
                    </button>
                  )}
                </div>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {modal && (
        <Modal
          title={modal === 'create' ? 'new auction' : 'edit auction'}
          onClose={() => setModal(null)}
        >
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">title</label>
            <input
              className="w-full px-3 py-2 text-sm"
              value={form.title}
              onChange={(e) => setForm((d) => ({ ...d, title: e.target.value }))}
            />
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">
              description
            </label>
            <input
              className="w-full px-3 py-2 text-sm"
              value={form.description}
              onChange={(e) => setForm((d) => ({ ...d, description: e.target.value }))}
            />
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">type</label>
            <select
              className="w-full px-3 py-2 text-sm"
              value={form.type}
              onChange={(e) => setForm((d) => ({ ...d, type: e.target.value }))}
            >
              {['DIGITAL', 'PHYSICAL', 'SHOUTOUT', 'CUSTOM'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          {form.type === 'CUSTOM' && (
            <div className="mb-3">
              <label className="block font-data font-bold text-sm mb-1 text-off-white">
                custom type label
              </label>
              <input
                className="w-full px-3 py-2 text-sm"
                value={form.custom_type_label}
                onChange={(e) => setForm((d) => ({ ...d, custom_type_label: e.target.value }))}
              />
            </div>
          )}
          <div className="mb-3 grid grid-cols-2 gap-3">
            <div>
              <label className="block font-data font-bold text-sm mb-1 text-off-white">
                starting price ($)
              </label>
              <input
                type="number"
                step="0.01"
                className="w-full px-3 py-2 text-sm"
                value={form.starting_dollars}
                onChange={(e) => setForm((d) => ({ ...d, starting_dollars: e.target.value }))}
              />
            </div>
            <div>
              <label className="block font-data font-bold text-sm mb-1 text-off-white">
                min increment ($)
              </label>
              <input
                type="number"
                step="0.01"
                className="w-full px-3 py-2 text-sm"
                value={form.increment_dollars}
                onChange={(e) => setForm((d) => ({ ...d, increment_dollars: e.target.value }))}
              />
            </div>
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">ends at</label>
            <input
              type="datetime-local"
              className="w-full px-3 py-2 text-sm"
              value={form.ends_at_local}
              onChange={(e) => setForm((d) => ({ ...d, ends_at_local: e.target.value }))}
            />
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">image</label>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={handleImageChange}
              className="max-w-full text-sm text-off-white/70"
            />
            {uploading && <p className="font-data text-xs text-off-white/55 mt-1">uploading…</p>}
            {uploadError && (
              <p className="text-sm mt-1" style={{ color: 'var(--danger-text)' }}>
                {uploadError}
              </p>
            )}
            {form.image_url && (
              <img src={form.image_url} alt="preview" className="mt-2 h-24 rounded-sm" />
            )}
          </div>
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
              id="auction_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="auction_active" className="font-data text-sm text-off-white">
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

      {offersFor && (
        <Modal title={`results — ${offersFor.title}`} onClose={() => setOffersFor(null)}>
          {offers.length === 0 ? (
            <p className="font-body text-sm text-off-white/55">No offers sent yet.</p>
          ) : (
            <div className="space-y-2">
              {offers.map((o) => (
                <Card key={o.id}>
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="font-data font-bold text-off-white">
                        rank {o.rank} · {fmt(o.amount_cents)}
                      </p>
                      <p className="font-data text-xs text-off-white/55">
                        expires {new Date(o.expires_at).toLocaleString()}
                      </p>
                    </div>
                    <StatusBadge status={o.status} />
                  </div>
                </Card>
              ))}
            </div>
          )}
        </Modal>
      )}

      {bidsFor && (
        <Modal title={`bids — ${bidsFor.title}`} onClose={() => setBidsFor(null)}>
          {bids.length === 0 ? (
            <p className="font-body text-sm text-off-white/55">No bids yet.</p>
          ) : (
            <div className="space-y-2">
              {bids.map((b) => (
                <Card key={b.id}>
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="font-data font-bold text-off-white">{fmt(b.amount_cents)}</p>
                      <p className="font-data text-xs text-off-white/55">
                        {new Date(b.created_at).toLocaleString()}
                      </p>
                    </div>
                    <StatusBadge status={b.status} />
                  </div>
                </Card>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
