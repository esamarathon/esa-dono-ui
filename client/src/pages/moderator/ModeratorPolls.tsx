import { useEffect, useState, type ChangeEvent } from 'react';
import moderatorClient, { uploadImage } from '../../api/moderator';
import Card from '../../components/Card';
import ImageCropDialog from '../../components/ImageCropDialog';
import { imageFileError } from '../../lib/imageUpload';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import ChannelPill from '../../components/ChannelPill';
import { AllocationSources } from '../../components/StaffAmounts';
import { useModeratorChannelFilter } from '../../context/ModeratorChannelFilterContext';
import { useFeatureFlags } from '../../context/FeatureFlagsContext';
import { apiErrorMessage, type Poll, type CustomEntry } from '../../types';
import { IncentiveOwnerSelect } from '../../components/IncentiveOwnerSelect';
import {
  availableOnSelected,
  defaultOwner,
  ownerLabel,
  ownerPayload,
} from '../../utils/incentiveOwner';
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

export default function ModeratorPolls() {
  const [polls, setPolls] = useState<Poll[]>([]);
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
  const [entriesPanel, setEntriesPanel] = useState<string | null>(null);
  const [entries, setEntries] = useState<CustomEntry[]>([]);
  const [entriesError, setEntriesError] = useState('');
  const { channels, events, selectedEventId, selectedChannelId } = useModeratorChannelFilter();

  const reload = () => moderatorClient.get('/polls').then((r) => setPolls(r.data));
  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const filteredPolls = polls.filter((p) =>
    availableOnSelected(p, { channels, events, selectedEventId, selectedChannelId }),
  );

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
        await moderatorClient.post('/polls', data);
      } else if (modal) {
        await moderatorClient.put(`/polls/${modal.id}`, data);
      }
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete poll?')) return;
    try {
      await moderatorClient.delete(`/polls/${id}`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Delete failed'));
    }
  };

  const addOption = async (pollId: string) => {
    const label = newOptions[pollId]?.trim();
    if (!label) return;
    try {
      await moderatorClient.post(`/polls/${pollId}/options`, {
        label,
        image_url: newOptionImages[pollId] ?? null,
      });
      setNewOptions((prev) => ({ ...prev, [pollId]: '' }));
      setNewOptionImages((prev) => ({ ...prev, [pollId]: null }));
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Failed to add option'));
    }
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
      const url = await uploadImage(cropped);
      setNewOptionImages((prev) => ({ ...prev, [pollId]: url }));
    } catch (err) {
      setError(apiErrorMessage(err, 'Image upload failed'));
    }
  };

  const deleteOption = async (id: string) => {
    try {
      await moderatorClient.delete(`/polls/options/${id}`);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Failed to delete option'));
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
      setOptionImage(await uploadImage(cropped));
    } catch (err) {
      setError(apiErrorMessage(err, 'Image upload failed'));
    } finally {
      setOptionUploading(false);
    }
  };

  const saveOption = async (id: string) => {
    if (!optionDraft.trim()) return;
    try {
      await moderatorClient.patch(`/polls/options/${id}`, {
        label: optionDraft.trim(),
        image_url: optionImage,
      });
      setEditingOptionId(null);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Failed to save option'));
    }
  };

  const loadEntries = async (pollId: string) => {
    setEntriesError('');
    try {
      const { data } = await moderatorClient.get(`/polls/${pollId}/custom-entries`);
      setEntries(data);
      setEntriesPanel(pollId);
    } catch (e) {
      setEntriesError(apiErrorMessage(e, 'Failed to load custom entries'));
    }
  };

  const handleApproveReject = async (entryId: string, status: string) => {
    setEntriesError('');
    try {
      await moderatorClient.patch(`/polls/custom-entries/${entryId}`, { status });
      await reload();
      if (entriesPanel) {
        const { data } = await moderatorClient.get(`/polls/${entriesPanel}/custom-entries`);
        setEntries(data);
      }
    } catch (e) {
      setEntriesError(apiErrorMessage(e, 'Failed to moderate entry'));
    }
  };

  const pendingCount = (poll: Poll) =>
    poll.custom_entries?.filter((e) => e.status === 'PENDING').length || 0;

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">polls</h1>
        <button onClick={openCreate} className="btrl-button">
          + new poll
        </button>
      </div>

      {!modal && error && (
        <p className="font-body text-sm mb-4" style={{ color: 'var(--danger-text)' }}>
          {error}
        </p>
      )}

      <div className="space-y-4">
        {filteredPolls.map((poll) => (
          <Card key={poll.id}>
            <div className="flex max-md:flex-col justify-between gap-y-3">
              <div>
                <div className="flex max-md:flex-wrap items-center gap-2">
                  <h2 className="font-data font-bold text-lg text-off-white">{poll.title}</h2>
                  <ChannelPill label={ownerLabel(poll, channels, events)} />
                </div>
                {poll.description && (
                  <p className="font-body text-sm text-off-white/55">{poll.description}</p>
                )}
                <p className="font-data text-xs text-off-white/55">
                  allocated: {fmt(poll.allocated_cents ?? poll.total_votes_cents)}
                  {poll.allow_custom_entries &&
                    ` · custom entries ${poll.auto_approve !== false && flags['auto-approve-custom-entries'] ? '(auto-approved)' : '(needs approval)'}`}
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
                          {opt.custom_entry_id ? ' · custom' : ''}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => startEditOption(opt)}
                          className="font-mono text-sm hover:underline"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          edit
                        </button>
                        <button
                          onClick={() => deleteOption(opt.id)}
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

            {poll.allow_custom_entries && (
              <button
                onClick={() => loadEntries(poll.id)}
                className="mt-3 font-data text-sm text-d-yellow hover:text-off-white"
              >
                {pendingCount(poll) > 0
                  ? `${pendingCount(poll)} pending entries`
                  : 'custom entries'}
              </button>
            )}

            {entriesPanel === poll.id && (
              <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
                <div className="flex items-center gap-2 mb-2">
                  <h4 className="font-data font-bold text-sm text-off-white">custom entries</h4>
                  <ChannelPill label={ownerLabel(poll, channels, events)} />
                </div>
                {entriesError && (
                  <p className="font-body text-sm mb-2" style={{ color: 'var(--danger-text)' }}>
                    {entriesError}
                  </p>
                )}
                {entries.length === 0 ? (
                  <p className="font-body text-sm text-off-white/55">No entries yet.</p>
                ) : (
                  <div className="space-y-2">
                    {entries.map((e) => (
                      <div
                        key={e.id}
                        className="flex max-md:flex-wrap justify-between items-center gap-x-3 text-sm p-2 rounded-sm"
                        style={{
                          background:
                            e.status === 'PENDING'
                              ? 'var(--accent-tint)'
                              : e.status === 'APPROVED'
                                ? 'var(--ok-tint)'
                                : 'var(--danger-tint)',
                        }}
                      >
                        <div>
                          <span
                            className={`font-data ${e.status === 'REJECTED' ? 'line-through text-off-white/55' : 'text-off-white'}`}
                          >
                            {e.label}
                          </span>
                          {e.option?.votes?.[0] && (
                            <span className="font-data text-xs text-off-white ml-2">
                              {fmt(e.option.votes[0].amount_cents)}
                            </span>
                          )}
                        </div>
                        <div className="flex max-md:flex-wrap items-center gap-2">
                          <span
                            className="font-mono text-sm px-2 py-0.5 rounded-sm font-bold"
                            style={{
                              color:
                                e.status === 'PENDING'
                                  ? 'var(--accent-text)'
                                  : e.status === 'APPROVED'
                                    ? 'var(--ok-text)'
                                    : 'var(--danger-text)',
                            }}
                          >
                            {e.status}
                          </span>
                          {e.status === 'PENDING' && (
                            <>
                              <button
                                onClick={() => handleApproveReject(e.id, 'APPROVED')}
                                className="font-mono text-sm hover:underline"
                                style={{ color: 'var(--ok-text)' }}
                              >
                                approve
                              </button>
                              <button
                                onClick={() => handleApproveReject(e.id, 'REJECTED')}
                                className="font-mono text-sm hover:underline"
                                style={{ color: 'var(--danger-text)' }}
                              >
                                reject
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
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
              id="modpoll_active"
              checked={form.is_active}
              onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
            />
            <label htmlFor="modpoll_active" className="font-data text-sm text-off-white">
              active
            </label>
          </div>
          <div className="mb-3 flex items-center gap-2">
            <input
              type="checkbox"
              id="modpoll_custom"
              checked={form.allow_custom_entries || false}
              onChange={(e) => setForm((d) => ({ ...d, allow_custom_entries: e.target.checked }))}
            />
            <label htmlFor="modpoll_custom" className="font-data text-sm text-off-white">
              allow custom entries
            </label>
          </div>
          {form.allow_custom_entries && (
            <div className="mb-3">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="modpoll_auto_approve"
                  checked={form.auto_approve ?? true}
                  onChange={(e) => setForm((d) => ({ ...d, auto_approve: e.target.checked }))}
                />
                <label htmlFor="modpoll_auto_approve" className="font-data text-sm text-off-white">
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
