import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  adminClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  refundPollOption: vi.fn(),
  refundTarget: vi.fn(),
  getReversalPreview: vi.fn(),
  uploadRewardImage: vi.fn(),
}));

vi.mock('../../src/api/admin', () => ({
  default: mocks.adminClient,
  refundPollOption: mocks.refundPollOption,
  refundTarget: mocks.refundTarget,
  getReversalPreview: mocks.getReversalPreview,
  uploadRewardImage: mocks.uploadRewardImage,
}));

import AdminPolls from '../../src/pages/admin/AdminPolls';
import { confirmCrop, stubCanvas } from '../helpers/crop';

const poll = {
  id: 'p1',
  title: 'Best Runner',
  description: null,
  options: [{ id: 'o1', label: 'Runner A', votes_cents: 0 }],
  total_votes_cents: 0,
  is_active: true,
  allow_custom_entries: false,
  channel_id: null,
};

describe('AdminPolls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('alert', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists polls', async () => {
    mocks.adminClient.get.mockResolvedValue({ data: [] });
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    render(<AdminPolls />);
    expect(await screen.findByText('Best Runner')).toBeInTheDocument();
    expect(screen.getByText(/Runner A/)).toBeInTheDocument();
  });

  it('creates a poll', async () => {
    mocks.adminClient.get.mockResolvedValue({ data: [] });
    mocks.adminClient.post.mockResolvedValue({ data: { id: 'p2' } });
    render(<AdminPolls />);
    fireEvent.click(await screen.findByRole('button', { name: '+ new poll' }));
    expect(screen.getByText('new poll')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/polls', expect.any(Object)),
    );
  });

  it('edits a poll', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    mocks.adminClient.put.mockResolvedValue({ data: poll });
    render(<AdminPolls />);
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[0]!);
    expect(screen.getByText('edit poll')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.put).toHaveBeenCalledWith('/polls/p1', expect.any(Object)),
    );
  });

  it('adds an option to a poll', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    mocks.adminClient.post.mockResolvedValue({ data: { id: 'o2' } });
    render(<AdminPolls />);
    const input = await screen.findByPlaceholderText('New option...');
    fireEvent.change(input, { target: { value: 'Runner B' } });
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/polls/p1/options', {
        label: 'Runner B',
        image_url: null,
      }),
    );
  });

  it('creates an option with a cropped image in one request (#622)', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    mocks.adminClient.post.mockResolvedValue({ data: { id: 'o2' } });
    mocks.uploadRewardImage.mockResolvedValue('/api/uploads/new.webp');
    render(<AdminPolls />);

    fireEvent.change(await screen.findByLabelText('New option image for Best Runner'), {
      target: { files: [new File(['x'], 'runner.png', { type: 'image/png' })] },
    });
    stubCanvas();
    await confirmCrop();
    expect(await screen.findByAltText('New option preview')).toHaveAttribute(
      'src',
      '/api/uploads/new.webp',
    );

    fireEvent.change(screen.getByPlaceholderText('New option...'), {
      target: { value: 'Runner B' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/polls/p1/options', {
        label: 'Runner B',
        image_url: '/api/uploads/new.webp',
      }),
    );
  });

  it('keeps each poll its own new-option text (#149)', async () => {
    const other = { ...poll, id: 'p2', title: 'Best Category', options: [] };
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll, other] : [] }),
    );
    mocks.adminClient.post.mockResolvedValue({ data: { id: 'o2' } });
    render(<AdminPolls />);
    await screen.findByText('Best Category');
    const [first, second] = screen.getAllByPlaceholderText('New option...');
    fireEvent.change(first!, { target: { value: 'Runner B' } });
    expect(second).toHaveValue('');
    fireEvent.change(second!, { target: { value: 'Any%' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'add' })[1]!);
    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/polls/p2/options', {
        label: 'Any%',
        image_url: null,
      }),
    );
    await waitFor(() => expect(second).toHaveValue(''));
    expect(first).toHaveValue('Runner B');
  });

  it('starts editing a poll option inline', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    mocks.adminClient.patch.mockResolvedValue({ data: { id: 'o1', label: 'Renamed' } });
    render(<AdminPolls />);
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[1]!);
    const inlineInputs = screen.getAllByRole('textbox');
    fireEvent.change(inlineInputs[inlineInputs.length - 1]!, { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.patch).toHaveBeenCalledWith('/polls/options/o1', expect.any(Object)),
    );
  });

  it('crops an option image while editing and saves it (#220, #615)', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    mocks.adminClient.patch.mockResolvedValue({ data: {} });
    mocks.uploadRewardImage.mockResolvedValue('/api/uploads/x.webp');
    render(<AdminPolls />);
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[1]!);
    fireEvent.change(screen.getByLabelText('Option image'), {
      target: { files: [new File(['x'], 'x.png', { type: 'image/png' })] },
    });
    stubCanvas();
    await confirmCrop();
    await waitFor(() => expect(mocks.uploadRewardImage).toHaveBeenCalled());
    expect(await screen.findByAltText('Option preview')).toHaveAttribute(
      'src',
      '/api/uploads/x.webp',
    );
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.patch).toHaveBeenCalledWith('/polls/options/o1', {
        label: 'Runner A',
        image_url: '/api/uploads/x.webp',
      }),
    );
  });

  it('refuses a file the server would refuse before offering the crop (#615)', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    render(<AdminPolls />);
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[1]!);
    fireEvent.change(screen.getByLabelText('Option image'), {
      target: { files: [new File(['x'], 'x.tiff', { type: 'image/tiff' })] },
    });
    expect(
      screen.getByText('Unsupported image type: image/tiff. Allowed: jpeg, png, webp, gif.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /square crop frame/i })).toBeNull();
    expect(mocks.uploadRewardImage).not.toHaveBeenCalled();
  });

  it('clears an option image on save (#220)', async () => {
    const imaged = {
      ...poll,
      options: [
        { id: 'o1', label: 'Runner A', votes_cents: 0, image_url: '/api/uploads/old.webp' },
      ],
    };
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [imaged] : [] }),
    );
    mocks.adminClient.patch.mockResolvedValue({ data: {} });
    render(<AdminPolls />);
    expect(await screen.findByAltText('Runner A')).toHaveAttribute('src', '/api/uploads/old.webp');
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'remove image' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.patch).toHaveBeenCalledWith('/polls/options/o1', {
        label: 'Runner A',
        image_url: null,
      }),
    );
  });

  it('keeps the current option image on a label-only save (#220)', async () => {
    const imaged = {
      ...poll,
      options: [
        { id: 'o1', label: 'Runner A', votes_cents: 0, image_url: '/api/uploads/old.webp' },
      ],
    };
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [imaged] : [] }),
    );
    mocks.adminClient.patch.mockResolvedValue({ data: {} });
    render(<AdminPolls />);
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[1]!);
    fireEvent.change(screen.getByLabelText('Option label'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.patch).toHaveBeenCalledWith('/polls/options/o1', {
        label: 'Renamed',
        image_url: '/api/uploads/old.webp',
      }),
    );
  });

  it('deletes a poll after confirmation', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    mocks.adminClient.delete.mockResolvedValue({ data: { success: true } });
    render(<AdminPolls />);
    fireEvent.click(await screen.findByRole('button', { name: 'delete' }));
    await waitFor(() => expect(mocks.adminClient.delete).toHaveBeenCalledWith('/polls/p1'));
  });

  it('shows extra custom-entry fields when allow_custom_entries is toggled on', async () => {
    mocks.adminClient.get.mockResolvedValue({ data: [] });
    render(<AdminPolls />);
    fireEvent.click(await screen.findByRole('button', { name: '+ new poll' }));
    fireEvent.click(screen.getByLabelText('allow custom entries'));
    expect(
      screen.getByLabelText('auto-approve write-ins (off = review before funds count)'),
    ).toBeInTheDocument();
    // The site-wide switch (off in tests: no flag provider) overrides this poll's setting.
    expect(screen.getByText(/Site-wide auto-approval is off/)).toBeInTheDocument();
  });

  it('fills all poll modal fields including custom entry options', async () => {
    mocks.adminClient.get.mockResolvedValue({ data: [] });
    mocks.adminClient.post.mockResolvedValue({ data: { id: 'p2' } });
    render(<AdminPolls />);

    fireEvent.click(await screen.findByRole('button', { name: '+ new poll' }));

    // Toggle allow_custom_entries ON to show extra fields
    fireEvent.click(screen.getByLabelText('allow custom entries'));
    // Toggle auto_approve OFF
    fireEvent.click(
      screen.getByLabelText('auto-approve write-ins (off = review before funds count)'),
    );
    // Fill max_entry_chars
    fireEvent.change(screen.getByPlaceholderText('40 (default)'), { target: { value: '100' } });
    // Toggle active off then back on
    fireEvent.click(screen.getByLabelText('active'));

    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/polls', expect.any(Object)),
    );
  });
});
