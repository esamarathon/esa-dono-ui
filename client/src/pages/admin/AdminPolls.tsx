import { useEffect, useState, type ChangeEvent } from 'react';
import adminClient, {
  refundPollOption,
  getReversalPreview,
  uploadRewardImage,
} from '../../api/admin';
import Card from '../../components/Card';
import ImageCropDialog from '../../components/ImageCropDialog';
import { imageFileError } from '../../lib/imageUpload';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import { AllocationSources } from '../../components/StaffAmounts';
import { reversalText } from '../../utils/money';
import { apiErrorMessage, type Poll, type Channel } from '../../types';
import { IncentiveOwnerSelect } from '../../components/IncentiveOwnerSelect';
import { useFeatureFlags } from '../../context/FeatureFlagsContext';
import { defaultOwner, ownerLabel, ownerPayload, useStaffEvents } from '../../utils/incentiveOwner';
import { DEFAULT_MAX_ENTRY_CHARS } from '@dono/shared';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

interface PollForm {
  id?: string;
  title: string;
  description: string;
  is_active: boolean;
  ends_at: string;
  allow_custom_entries: boolean;
  max_entry_chars: number | string;
  auto_approve: boolean;
  channel_id: string | null;
  event_id: string | null;
}

const EMPTY: PollForm = {
  title: '',
  description: '',
  is_active: true,
  ends_at: '',
  allow_custom_entries: false,
  max_entry_chars: '',
  auto_approve: true,
  channel_id: null,
  event_id: null,
};

type PollModal = 'create' | Poll | null;

export default function AdminPolls() {
  const [polls, setPolls] = useState<Poll[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const events = useStaffEvents(adminClient);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<PollModal>(null);
  const [form, setForm] = useState<PollForm>(EMPTY);
  const { flags } = useFeatureFlags();
  // Keyed by poll id: each poll's 'add option' input keeps its own text (#149).
  const [newOptions, setNewOptions] = useState<Record<string, string>>({});
  const [editingOptionId, setEditingOptionId] = useState<string | null>(null);
  const [optionDraft, setOptionDraft] = useState('');
  const [optionImage, setOptionImage] = useState<string | null>(null);
  const [optionPending, setOptionPending] = useState<File | null>(null);
  const [optionUploading, setOptionUploading] = useState(false);
  // A new option can carry its image in the create request (#622).
  const [newOptionImages, setNewOptionImages] = useState<Record<string, string | null>>({});
  const [newOptionCrop, setNewOptionCrop] = useState<{ pollId: string; file: File } | null>(null);
  const [error, setError] = useState('');

  const reload = () => adminClient.get('/polls').then((r) => setPolls(r.data));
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
  const openEdit = (p: Poll) => {
    setForm({
      ...p,
      ends_at: p.ends_at ? p.ends_at.slice(0, 16) : '',
      max_entry_chars: p.max_entry_chars ?? '',
      channel_id: p.channel_id ?? null,
      event_id: p.event_id,
    } as PollForm);
    setModal(p);
    setError('');
  };

  const handleSave = async () => {
    setError('');
    try {
      const data = {
        ...form,
        ...ownerPayload(form),
        ends_at: form.ends_at || null,
        max_entry_chars: form.max_entry_chars ? parseInt(String(form.max_entry_chars)) : null,
        allow_custom_entries: form.allow_custom_entries || false,
      };
      if (modal === 'create') {
        await adminClient.post('/polls', data);
      } else if (modal) {
        await adminClient.put(`/polls/${modal.id}`, data);
      }
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete poll?')) return;
    await adminClient.delete(`/polls/${id}`);
    await reload();
  };

  const addOption = async (pollId: string) => {
    const label = newOptions[pollId]?.trim();
    if (!label) return;
    await adminClient.post(`/polls/${pollId}/options`, {
      label,
      image_url: newOptionImages[pollId] ?? null,
    });
    setNewOptions((prev) => ({ ...prev, [pollId]: '' }));
    setNewOptionImages((prev) => ({ ...prev, [pollId]: null }));
    await reload();
  };

  const pickNewOptionImage = (pollId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset now, so choosing the same file again reopens the crop after a cancel.
    e.target.value = '';
    if (!file) return;
    const problem = imageFileError(file);
    if (problem) {
      setError(problem);
      return;
    }
    setNewOptionCrop({ pollId, file });
  };

  const uploadNewOptionCrop = async (cropped: File) => {
    const pollId = newOptionCrop!.pollId;
    setNewOptionCrop(null);
    setError('');
    try {
      const url = await uploadRewardImage(cropped);
      setNewOptionImages((prev) => ({ ...prev, [pollId]: url }));
    } catch (err) {
      setError(apiErrorMessage(err, 'Image upload failed'));
    }
  };

  const deleteOption = async (id: string, label: string, allocatedCents: number) => {
    try {
      const preview = await getReversalPreview(`/polls/options/${id}/reversal-preview`);
      if (
        !confirm(
          `Reverse ${fmt(allocatedCents)} allocated votes and remove "${label}"? History stays. This cannot be undone. Server preview:\n${reversalText(preview)}`,
        )
      )
        return;
      await adminClient.delete(`/polls/options/${id}`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Remove failed'));
    }
  };

  const handleRefundOption = async (id: string, label: string) => {
    try {
      const preview = await getReversalPreview(`/polls/options/${id}/reversal-preview`);
      if (!confirm(`Reverse all votes for "${label}"? Server preview:\n${reversalText(preview)}`))
        return;
      const result = await refundPollOption(id);
      alert(`Reversed ${result.refunded_count} vote(s), allocated ${fmt(result.refunded_cents)}.`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Refund failed'));
    }
  };

  /** The pictures already on the other options of this poll, shown beside the crop (#615). */
  const thumbnailsFor = (pollId: string, excludeId?: string | null) =>
    polls
      .find((p) => p.id === pollId)
      ?.options.filter((o) => o.image_url && o.id !== excludeId)
      .map((o) => ({ src: o.image_url!, alt: o.label })) ?? [];

  /** Which poll the option being edited belongs to. */
  const editingPollId = polls.find((p) => p.options.some((o) => o.id === editingOptionId))?.id;

  const startEditOption = (opt: { id: string; label: string; image_url?: string | null }) => {
    setEditingOptionId(opt.id);
    setOptionDraft(opt.label);
    setOptionImage(opt.image_url ?? null);
  };

  const handleOptionImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset now, so choosing the same file again reopens the crop after a cancel.
    e.target.value = '';
    if (!file) return;
    const problem = imageFileError(file);
    if (problem) {
      setError(problem);
      return;
    }
    setOptionPending(file);
  };

  const uploadOptionCrop = async (cropped: File) => {
    setOptionPending(null);
    setOptionUploading(true);
    try {
      setOptionImage(await uploadRewardImage(cropped));
    } catch (err) {
      setError(apiErrorMessage(err, 'Image upload failed'));
    } finally {
      setOptionUploading(false);
    }
  };

  const saveOption = async (id: string) => {
    if (!optionDraft.trim()) return;
    await adminClient.patch(`/polls/options/${id}`, {
      label: optionDraft.trim(),
      image_url: optionImage,
    });
    setEditingOptionId(null);
    await reload();
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">polls</h1>
        <button onClick={openCreate} className="btrl-button">
          + new poll
        </button>
      </div>

      {!modal && error && <p role="alert">{error}</p>}
      <div className="space-y-4">
        {polls.map((poll) => (
          <Card key={poll.id}>
            <div className="flex max-md:flex-col justify-between gap-y-3">
              <div>
                <h2 className="font-data font-bold text-lg text-off-white">{poll.title}</h2>
                {poll.description && (
                  <p className="font-body text-sm text-off-white/55">{poll.description}</p>
                )}
                <p className="font-data text-xs text-off-white/55">
                  allocated: {fmt(poll.allocated_cents ?? poll.total_votes_cents)}
                </p>
                <p className="font-data text-xs text-off-white/40">
                  channel: {ownerLabel(poll, channels, events)}
                </p>
                <AllocationSources row={poll} />
                <div className="mt-2">
                  <StatusBadge active={poll.is_active} />
                </div>
              </div>
              <div className="flex gap-2 max-md:gap-x-4">
                <button
                  onClick={() => openEdit(poll)}
                  className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                >
                  edit
                </button>
                <button
                  onClick={() => handleDelete(poll.id)}
                  className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                  style={{ color: 'var(--danger-text)' }}
                >
                  delete
                </button>
              </div>
            </div>
            <div className="mt-3 space-y-1">
              {poll.options.map((opt) => (
                <div
                  key={opt.id}
                  className="flex max-md:flex-wrap justify-between items-center gap-x-3 text-sm px-2 py-1 rounded-sm"
                  style={{ background: 'var(--row-alt)' }}
                >
                  {editingOptionId === opt.id ? (
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center">
                        <input
                          autoFocus
                          aria-label="Option label"
                          className="flex-1 min-w-0 px-2 py-1 text-sm"
                          value={optionDraft}
                          onChange={(e) => setOptionDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveOption(opt.id);
                            if (e.key === 'Escape') setEditingOptionId(null);
                          }}
                        />
                        <button
                          onClick={() => saveOption(opt.id)}
                          disabled={optionUploading}
                          className="ml-2 font-mono text-sm hover:underline"
                          style={{ color: 'var(--ok-text)' }}
                        >
                          save
                        </button>
                        <button
                          onClick={() => setEditingOptionId(null)}
                          className="ml-2 font-mono text-sm hover:underline text-off-white/55"
                        >
                          cancel
                        </button>
                      </div>
                      <div className="flex max-md:flex-wrap items-center gap-2">
                        {optionImage && (
                          <img
                            src={optionImage}
                            alt="Option preview"
                            className="h-10 w-10 shrink-0 object-cover rounded-sm"
                          />
                        )}
                        <input
                          type="file"
                          accept="image/*"
                          aria-label="Option image"
                          className="min-w-0"
                          onChange={handleOptionImageUpload}
                          disabled={optionUploading}
                        />
                        {optionImage && (
                          <button
                            onClick={() => setOptionImage(null)}
                            className="font-mono text-sm hover:underline"
                            style={{ color: 'var(--danger-text)' }}
                          >
                            remove image
                          </button>
                        )}
                        {optionUploading && (
                          <span className="font-data text-xs text-off-white/55">Uploading…</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 min-w-0">
                        {opt.image_url && (
                          <img
                            src={opt.image_url}
                            alt={opt.label}
                            loading="lazy"
                            className="h-8 w-8 shrink-0 object-cover rounded-sm"
                          />
                        )}
                        <span className="font-data text-off-white">
                          {opt.label} ({fmt(opt.votes_cents)})
                        </span>
                      </div>
                      <div className="flex max-md:flex-wrap gap-2">
                        <button
                          onClick={() => startEditOption(opt)}
                          className="font-mono text-sm hover:underline"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          edit
                        </button>
                        <button
                          onClick={() => handleRefundOption(opt.id, opt.label)}
                          className="font-mono text-sm hover:underline"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          reverse votes
                        </button>
                        <button
                          onClick={() => deleteOption(opt.id, opt.label, opt.votes_cents)}
                          className="font-mono text-sm hover:underline"
                          style={{ color: 'var(--danger-text)' }}
                        >
                          remove
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
              <div className="flex max-md:flex-wrap items-center gap-2 mt-2">
                <input
                  className="flex-1 min-w-0 px-2 py-1 text-sm"
                  placeholder="New option..."
                  value={newOptions[poll.id] ?? ''}
                  onChange={(e) =>
                    setNewOptions((prev) => ({ ...prev, [poll.id]: e.target.value }))
                  }
                  onKeyDown={(e) => e.key === 'Enter' && addOption(poll.id)}
                />
                {newOptionImages[poll.id] && (
                  <span className="flex items-center gap-1">
                    <img
                      src={newOptionImages[poll.id]!}
                      alt="New option preview"
                      className="h-8 w-8 shrink-0 object-cover rounded-sm"
                    />
                    <button
                      onClick={() => setNewOptionImages((prev) => ({ ...prev, [poll.id]: null }))}
                      className="font-mono text-xs hover:underline"
                      style={{ color: 'var(--danger-text)' }}
                    >
                      clear image
                    </button>
                  </span>
                )}
                <label
                  className="font-mono text-sm tracking-wider uppercase cursor-pointer text-d-yellow hover:text-off-white"
                  title="Add an image to the new option"
                >
                  image
                  <input
                    type="file"
                    accept="image/*"
                    aria-label={`New option image for ${poll.title}`}
                    className="sr-only"
                    onChange={(e) => pickNewOptionImage(poll.id, e)}
                  />
                </label>
                <button
                  onClick={() => addOption(poll.id)}
                  className="btrl-button btrl-button-ghost text-sm"
                >
                  add
                </button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {optionPending && (
        <ImageCropDialog
          file={optionPending}
          onCancel={() => setOptionPending(null)}
          onConfirm={uploadOptionCrop}
          thumbnails={editingPollId ? thumbnailsFor(editingPollId, editingOptionId) : []}
        />
      )}
      {newOptionCrop && (
        <ImageCropDialog
          file={newOptionCrop.file}
          onCancel={() => setNewOptionCrop(null)}
          onConfirm={uploadNewOptionCrop}
          thumbnails={thumbnailsFor(newOptionCrop.pollId)}
        />
      )}

      {modal && (
        <Modal title={modal === 'create' ? 'new poll' : 'edit poll'} onClose={() => setModal(null)}>
          {modal === 'create' && (
            <p className="mb-3 text-sm" style={{ color: 'var(--accent-text)' }}>
              Poll options are added on the main polls page after the poll is created.
            </p>
          )}
          {(
            [
              { key: 'title', label: 'Title' },
              { key: 'description', label: 'Description' },
            ] as { key: keyof PollForm; label: string }[]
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
              ends at (optional)
            </label>
            <input
              type="datetime-local"
              className="w-full px-3 py-2 text-sm"
              value={form.ends_at ?? ''}
              onChange={(e) => setForm((d) => ({ ...d, ends_at: e.target.value }))}
            />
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
              id="poll_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="poll_active" className="font-data text-sm text-off-white">
              active
            </label>
          </div>
          <div className="mb-3 flex items-center gap-2">
            <input
              type="checkbox"
              id="poll_custom"
              checked={form.allow_custom_entries || false}
              onChange={(e) => setForm((d) => ({ ...d, allow_custom_entries: e.target.checked }))}
            />
            <label htmlFor="poll_custom" className="font-data text-sm text-off-white">
              allow custom entries
            </label>
          </div>
          {form.allow_custom_entries && (
            <div className="mb-3">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="poll_auto_approve"
                  checked={form.auto_approve ?? true}
                  onChange={(e) => setForm((d) => ({ ...d, auto_approve: e.target.checked }))}
                />
                <label htmlFor="poll_auto_approve" className="font-data text-sm text-off-white">
                  auto-approve write-ins (off = review before funds count)
                </label>
              </div>
              {!flags['auto-approve-custom-entries'] && (
                <p className="mt-1 font-data text-xs" style={{ color: 'var(--warn-text)' }}>
                  Site-wide auto-approval is off (feature flag auto-approve-custom-entries): every
                  write-in waits for moderator approval, whatever this poll says.
                </p>
              )}
            </div>
          )}
          {form.allow_custom_entries && (
            <div className="mb-3">
              <label className="block font-data font-bold text-sm mb-1 text-off-white">
                max entry characters (optional)
              </label>
              <input
                type="number"
                className="w-full px-3 py-2 text-sm"
                value={form.max_entry_chars ?? ''}
                onChange={(e) => setForm((d) => ({ ...d, max_entry_chars: e.target.value }))}
                placeholder={`${DEFAULT_MAX_ENTRY_CHARS} (default)`}
              />
            </div>
          )}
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
