import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import RewardForm from '../../src/components/RewardForm';
import Modal from '../../src/components/Modal';
import type { Reward } from '../../src/types';
import { confirmCrop, stubCanvas } from '../helpers/crop';

const reward: Reward = {
  id: 'r1',
  title: 'T-shirt',
  description: 'Soft cotton',
  type: 'PHYSICAL',
  cost_cents: 2000,
  quantity_total: 10,
  quantity_claimed: 2,
  max_per_donation: 5,
  max_per_account: 2,
  is_active: true,
  custom_type_label: '',
  image_url: null,
  channel_id: null,
  event_id: 'e1',
  option_sets: JSON.stringify([{ name: 'size', values: ['Large'] }]),
  variants: [
    {
      id: 'v1',
      options: '{"size":"Large"}',
      options_key: 'size=Large',
      quantity_total: 4,
      quantity_claimed: 0,
      is_active: true,
    },
  ],
};

function renderForm(
  overrides: {
    reward?: Reward | null;
    upload?: (file: File) => Promise<string>;
    onCancel?: () => void;
  } = {},
) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onCancel = overrides.onCancel ?? vi.fn();
  const upload = vi.fn(overrides.upload ?? (async () => '/api/uploads/u.webp'));
  render(
    <RewardForm
      reward={overrides.reward ?? null}
      channels={[]}
      events={[]}
      upload={upload}
      onSave={onSave}
      onCancel={onCancel}
    />,
  );
  return { onSave, onCancel, upload };
}

describe('RewardForm', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps typed values and generated variant rows to the create payload (S4)', async () => {
    const { onSave } = renderForm();

    fireEvent.change(screen.getByLabelText('Cost (dollars)'), { target: { value: '2.50' } });
    fireEvent.change(screen.getByLabelText('Quantity (blank=unlimited)'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: '+ option set' }));
    fireEvent.change(screen.getByPlaceholderText('name (e.g. size)'), {
      target: { value: 'size' },
    });
    fireEvent.change(
      screen.getByPlaceholderText('values, comma separated (e.g. Small, Medium, Large)'),
      { target: { value: 'Small, Large' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'generate combinations' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    // Blanks map to null caps; dollars map to integer cents; the replace-set
    // carries plain options objects and positional sort_order (#67).
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      cost_cents: 250,
      quantity_total: 3,
      max_per_donation: null,
      max_per_account: null,
      option_sets: [{ name: 'size', values: ['Small', 'Large'] }],
      variants: [
        { options: { size: 'Small' }, sort_order: 0, quantity_total: null, is_active: true },
        { options: { size: 'Large' }, sort_order: 1, quantity_total: null, is_active: true },
      ],
    });
  });

  it('omits a blank option-set row from the payload', async () => {
    const { onSave } = renderForm();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Pin' } });
    fireEvent.click(screen.getByRole('button', { name: '+ option set' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].option_sets).toBeNull();
  });

  it('prefills an existing reward and keeps variant row ids on save (S4)', async () => {
    const { onSave } = renderForm({ reward });

    // Number inputs normalize '20.00' to 20; the payload still sends integer cents.
    expect(screen.getByLabelText('Cost (dollars)')).toHaveValue(20);
    expect(screen.getByLabelText('Quantity (blank=unlimited)')).toHaveValue(10);
    expect(screen.getByLabelText('Max per donation (blank=uncapped)')).toHaveValue(5);
    expect(screen.getByLabelText('Max per account (blank=uncapped)')).toHaveValue(2);
    // The variant row displays from its parsed options object (#67/S12).
    expect(screen.getByText('Large')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      id: 'r1',
      cost_cents: 2000,
      quantity_total: 10,
      max_per_donation: 5,
      max_per_account: 2,
      variants: [
        { id: 'v1', options: { size: 'Large' }, sort_order: 0, quantity_total: 4, is_active: true },
      ],
    });
  });

  it('shows the custom type label field only for CUSTOM type (S4)', () => {
    renderForm();

    expect(screen.queryByText('custom type label')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('type'), { target: { value: 'CUSTOM' } });
    expect(screen.getByText('custom type label')).toBeInTheDocument();
  });

  it('surfaces a save failure in the form', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('nope'));
    render(
      <RewardForm
        reward={null}
        channels={[]}
        events={[]}
        upload={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(await screen.findByText('Save failed')).toBeInTheDocument();
  });

  it('crops a chosen picture before uploading it (#615)', async () => {
    const { upload } = renderForm();
    stubCanvas();
    fireEvent.change(screen.getByLabelText('Image file'), {
      target: { files: [new File(['x'], 'shirt.png', { type: 'image/png' })] },
    });
    await confirmCrop();

    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const uploaded = upload.mock.calls[0]![0] as File;
    expect(uploaded.name).toBe('shirt-cropped.webp');
    expect(uploaded.type).toBe('image/webp');
    expect(screen.getByAltText('preview')).toHaveAttribute('src', '/api/uploads/u.webp');
  });

  it('keeps the picture it already had when the crop is cancelled (#615)', async () => {
    const { upload } = renderForm({ reward: { ...reward, image_url: '/api/uploads/old.webp' } });
    stubCanvas();
    fireEvent.change(screen.getByLabelText('Image file'), {
      target: { files: [new File(['x'], 'shirt.png', { type: 'image/png' })] },
    });
    const crop = (await screen.findByRole('group', { name: /square crop frame/i })).closest(
      '[data-feedback-overlay]',
    )!;
    fireEvent.click(within(crop as HTMLElement).getByRole('button', { name: 'cancel' }));

    expect(upload).not.toHaveBeenCalled();
    expect(screen.getByAltText('preview')).toHaveAttribute('src', '/api/uploads/old.webp');
  });

  it('closes only the crop on Escape inside the reward modal (#615)', async () => {
    const closeModal = vi.fn();
    stubCanvas();
    render(
      <Modal title="reward" onClose={closeModal}>
        <RewardForm
          reward={null}
          channels={[]}
          events={[]}
          upload={vi.fn()}
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />
      </Modal>,
    );
    fireEvent.change(screen.getByLabelText('Image file'), {
      target: { files: [new File(['x'], 'shirt.png', { type: 'image/png' })] },
    });
    await screen.findByRole('group', { name: /square crop frame/i });
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('group', { name: /square crop frame/i })).toBeNull();
    expect(closeModal).not.toHaveBeenCalled();
  });
});
