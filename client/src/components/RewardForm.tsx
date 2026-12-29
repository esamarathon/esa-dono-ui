import { useRef, useState } from 'react';
import ImageCropDialog from './ImageCropDialog';
import { imageFileError } from '../lib/imageUpload';
import { IncentiveOwnerSelect } from './IncentiveOwnerSelect';
import RewardVariantsEditor from './RewardVariantsEditor';
import { apiErrorMessage, type Channel, type Event, type Reward } from '../types';
import {
  parseOptionSets,
  usableOptionSets,
  type OptionSetDraft,
  type VariantRow,
} from '../lib/rewardVariants';
import { defaultOwner, ownerPayload } from '../utils/incentiveOwner';

/** The reward editor's form state: dollars as typed, blanks as '' or null. */
export interface RewardFormValues {
  id?: string;
  title: string;
  description: string;
  type: string;
  cost_dollars: number | string;
  quantity_total: number | string | null;
  max_per_donation: number | string | null;
  max_per_account: number | string | null;
  is_active: boolean;
  custom_type_label: string;
  image_url: string | null;
  channel_id: string | null;
  event_id: string | null;
}

// Shared with the component tests; not a render-time export.
// eslint-disable-next-line react-refresh/only-export-components
export const EMPTY_REWARD_FORM: RewardFormValues = {
  title: '',
  description: '',
  type: 'DIGITAL',
  cost_dollars: '1.00',
  quantity_total: '',
  max_per_donation: '',
  max_per_account: '',
  is_active: true,
  custom_type_label: '',
  image_url: null,
  channel_id: null,
  event_id: null,
};

/** The create/update body the reward editor saves. */
// eslint-disable-next-line react-refresh/only-export-components
export function rewardFormPayload(
  form: RewardFormValues,
  optionSets: OptionSetDraft[],
  variantRows: VariantRow[],
) {
  const sets = usableOptionSets(optionSets);
  return {
    ...form,
    ...ownerPayload(form),
    cost_cents: Math.round(parseFloat(String(form.cost_dollars)) * 100),
    quantity_total: blankableNumber(form.quantity_total),
    max_per_donation: blankableNumber(form.max_per_donation),
    max_per_account: blankableNumber(form.max_per_account),
    option_sets: sets.length ? sets : null,
    variants: variantRows.map((row, index) => ({
      ...(row.id ? { id: row.id } : {}),
      options: row.options,
      sort_order: index,
      quantity_total: blankableNumber(row.quantity_total),
      is_active: row.is_active,
    })),
  };
}

export type RewardWritePayload = ReturnType<typeof rewardFormPayload>;

function blankableNumber(value: number | string | null): number | null {
  return value === '' || value === null ? null : Number(value);
}

/**
 * The staff reward editor body, shared by the admin and moderator pages (S4).
 * It owns the form, option-set and variant-row state (resets on mount via the
 * page's modal `key`); the page owns the modal, the request and the list.
 * `reward: null` creates.
 */
export default function RewardForm({
  reward,
  channels,
  events,
  upload,
  onSave,
  onCancel,
}: {
  reward: Reward | null;
  channels: Channel[];
  events: Event[];
  /** Uploads an image and returns its URL, from the page's staff API client. */
  upload: (file: File) => Promise<string>;
  onSave: (data: RewardWritePayload) => Promise<void>;
  onCancel: () => void;
}) {
  const initial = reward
    ? {
        form: {
          ...reward,
          cost_dollars: (reward.cost_cents / 100).toFixed(2),
          quantity_total: reward.quantity_total ?? '',
          max_per_donation: reward.max_per_donation ?? '',
          max_per_account: reward.max_per_account ?? '',
          image_url: reward.image_url ?? null,
          channel_id: reward.channel_id ?? null,
          event_id: reward.event_id,
        } as RewardFormValues,
        optionSets: parseOptionSets(reward.option_sets).map((s) => ({
          name: s.name,
          values: s.values.join(', '),
        })),
        variantRows: (reward.variants ?? []).map((v) => ({
          id: v.id,
          options: JSON.parse(v.options) as Record<string, string>,
          quantity_total: v.quantity_total ?? '',
          is_active: v.is_active !== false,
        })),
      }
    : { form: { ...EMPTY_REWARD_FORM, ...defaultOwner(events) }, optionSets: [], variantRows: [] };
  const [form, setForm] = useState<RewardFormValues>(initial.form);
  const [optionSets, setOptionSets] = useState<OptionSetDraft[]>(initial.optionSets);
  const [variantRows, setVariantRows] = useState<VariantRow[]>(initial.variantRows);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  /** The file waiting in the crop step (#615); uploaded once the crop is confirmed. */
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset now, so choosing the same file again reopens the crop after a cancel.
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setUploadError('');
    const problem = imageFileError(file);
    if (problem) {
      setUploadError(problem);
      return;
    }
    setPendingImage(file);
  };

  const uploadCropped = async (cropped: File) => {
    setPendingImage(null);
    setUploading(true);
    setUploadError('');
    try {
      const url = await upload(cropped);
      setForm((d) => ({ ...d, image_url: url }));
    } catch (err) {
      setUploadError(apiErrorMessage(err, 'Upload failed'));
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    setError('');
    try {
      await onSave(rewardFormPayload(form, optionSets, variantRows));
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  return (
    <div>
      {(
        [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'description', label: 'Description', type: 'text' },
        ] as { key: keyof RewardFormValues; label: string; type: string; step?: string }[]
      ).map((f) => (
        <div key={f.key} className="mb-3">
          <label
            htmlFor={`reward-${f.key}`}
            className="block font-data font-bold text-sm mb-1 text-off-white"
          >
            {f.label}
          </label>
          <input
            id={`reward-${f.key}`}
            type={f.type}
            step={f.step}
            className="w-full px-3 py-2 text-sm"
            value={(form[f.key] as string | number | undefined) ?? ''}
            onChange={(e) => setForm((d) => ({ ...d, [f.key]: e.target.value }))}
          />
        </div>
      ))}
      <div className="mb-3">
        <label
          htmlFor="reward-type"
          className="block font-data font-bold text-sm mb-1 text-off-white"
        >
          type
        </label>
        <select
          id="reward-type"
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
          <label
            htmlFor="reward-custom_type_label"
            className="block font-data font-bold text-sm mb-1 text-off-white"
          >
            custom type label
          </label>
          <input
            id="reward-custom_type_label"
            className="w-full px-3 py-2 text-sm"
            value={form.custom_type_label ?? ''}
            onChange={(e) => setForm((d) => ({ ...d, custom_type_label: e.target.value }))}
          />
        </div>
      )}
      {(
        [
          { key: 'cost_dollars', label: 'Cost (dollars)', type: 'number', step: '0.01' },
          { key: 'quantity_total', label: 'Quantity (blank=unlimited)', type: 'number' },
          {
            key: 'max_per_donation',
            label: 'Max per donation (blank=uncapped)',
            type: 'number',
          },
          { key: 'max_per_account', label: 'Max per account (blank=uncapped)', type: 'number' },
        ] as { key: keyof RewardFormValues; label: string; type: string; step?: string }[]
      ).map((f) => (
        <div key={f.key} className="mb-3">
          <label
            htmlFor={`reward-${f.key}`}
            className="block font-data font-bold text-sm mb-1 text-off-white"
          >
            {f.label}
          </label>
          <input
            id={`reward-${f.key}`}
            type={f.type}
            step={f.step}
            className="w-full px-3 py-2 text-sm"
            value={(form[f.key] as string | number | undefined) ?? ''}
            onChange={(e) => setForm((d) => ({ ...d, [f.key]: e.target.value }))}
          />
        </div>
      ))}
      {/* Variant rows (#67) */}
      <RewardVariantsEditor
        optionSets={optionSets}
        setOptionSets={setOptionSets}
        rows={variantRows}
        setRows={setVariantRows}
      />
      {/* Image upload */}
      <div className="mb-3">
        <label className="block font-data font-bold text-sm mb-1 text-off-white">
          image{' '}
          <span className="text-off-white/40 font-normal">
            (optional · jpeg/png/webp/gif, max 8 MB)
          </span>
        </label>
        {form.image_url && (
          <div className="flex items-center gap-3 mb-2">
            <img src={form.image_url} alt="preview" className="w-20 h-20 object-cover rounded-sm" />
            <button
              type="button"
              onClick={() => setForm((d) => ({ ...d, image_url: null }))}
              className="font-mono text-xs hover:underline"
              style={{ color: 'var(--danger-text)' }}
            >
              remove
            </button>
          </div>
        )}
        <input
          ref={fileRef}
          aria-label="Image file"
          type="file"
          accept="image/*"
          className="w-full text-sm text-off-white/70"
          disabled={uploading}
          onChange={handleImageChange}
        />
        {uploading && <p className="font-data text-xs text-off-white/55 mt-1">Uploading…</p>}
        {uploadError && (
          <p className="font-data text-xs mt-1" style={{ color: 'var(--danger-text)' }}>
            {uploadError}
          </p>
        )}
      </div>
      {pendingImage && (
        <ImageCropDialog
          file={pendingImage}
          onCancel={() => setPendingImage(null)}
          onConfirm={uploadCropped}
        />
      )}
      <IncentiveOwnerSelect
        channels={channels}
        events={events}
        owner={form}
        fixedEventId={reward?.event_id}
        onChange={(owner) => setForm((d) => ({ ...d, ...owner }))}
      />
      <div className="mb-3 flex items-center gap-2">
        <input
          type="checkbox"
          id="reward_active"
          checked={form.is_active}
          onChange={(e) => setForm((d) => ({ ...d, is_active: e.target.checked }))}
        />
        <label htmlFor="reward_active" className="font-data text-sm text-off-white">
          active
        </label>
      </div>
      {error && (
        <p className="text-sm mb-2" style={{ color: 'var(--danger-text)' }}>
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="btrl-button btrl-button-outline">
          cancel
        </button>
        <button onClick={handleSave} disabled={uploading} className="btrl-button">
          save
        </button>
      </div>
    </div>
  );
}
