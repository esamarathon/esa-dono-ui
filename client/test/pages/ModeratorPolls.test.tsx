import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const moderatorClient = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

const uploadImage = vi.hoisted(() => vi.fn());

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient, uploadImage }));

import { confirmCrop, loadCropPicture, stubCanvas } from '../helpers/crop';

import { ModeratorChannelFilterProvider } from '../../src/context/ModeratorChannelFilterContext';
import ModeratorPolls from '../../src/pages/moderator/ModeratorPolls';

const poll = {
  id: 'p1',
  title: 'Best runner',
  description: null,
  options: [{ id: 'o1', label: 'Runner A', votes_cents: 500 }],
  total_votes_cents: 500,
  ends_at: null,
  is_active: true,
  allow_custom_entries: false,
  channel_id: null,
};

describe('ModeratorPolls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists polls with their options', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Best runner')).toBeInTheDocument();
    expect(screen.getByText(/Runner A/)).toBeInTheDocument();
  });

  it('adds an option to a poll', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    moderatorClient.post.mockResolvedValue({ data: { id: 'o2' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.change(await screen.findByPlaceholderText('New option...'), {
      target: { value: 'Runner B' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() =>
      expect(moderatorClient.post).toHaveBeenCalledWith('/polls/p1/options', {
        label: 'Runner B',
        image_url: null,
      }),
    );
  });

  it('keeps each poll its own new-option text (#149)', async () => {
    const other = { ...poll, id: 'p2', title: 'Best category', options: [] };
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll, other] : [] }),
    );
    moderatorClient.post.mockResolvedValue({ data: { id: 'o2' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    await screen.findByText('Best category');
    const [first, second] = screen.getAllByPlaceholderText('New option...');
    fireEvent.change(first!, { target: { value: 'Runner B' } });
    expect(second).toHaveValue('');
    fireEvent.change(second!, { target: { value: 'Any%' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'add' })[1]!);

    await waitFor(() =>
      expect(moderatorClient.post).toHaveBeenCalledWith('/polls/p2/options', {
        label: 'Any%',
        image_url: null,
      }),
    );
    await waitFor(() => expect(second).toHaveValue(''));
    expect(first).toHaveValue('Runner B');
  });

  it('removes an option from a poll', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    moderatorClient.delete.mockResolvedValue({ data: { success: true } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'remove' }));

    await waitFor(() => expect(moderatorClient.delete).toHaveBeenCalledWith('/polls/options/o1'));
  });

  it('loads custom entries for a poll', async () => {
    const customPoll = { ...poll, allow_custom_entries: true };
    moderatorClient.get.mockImplementation((path: string) => {
      if (path === '/polls') return Promise.resolve({ data: [customPoll] });
      if (path === '/polls/p1/custom-entries') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'custom entries' }));

    expect(await screen.findByText(/No entries yet/)).toBeInTheDocument();
  });

  it('approves a pending custom entry (#45)', async () => {
    const pendingEntry = { id: 'e1', label: 'My idea', status: 'PENDING' };
    const customPoll = { ...poll, allow_custom_entries: true, custom_entries: [pendingEntry] };
    moderatorClient.get.mockImplementation((path: string) => {
      if (path === '/polls') return Promise.resolve({ data: [customPoll] });
      if (path === '/polls/p1/custom-entries') return Promise.resolve({ data: [pendingEntry] });
      return Promise.resolve({ data: [] });
    });
    moderatorClient.patch.mockResolvedValue({ data: { ...pendingEntry, status: 'APPROVED' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /pending entries/ }));
    expect(await screen.findByText('My idea')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'approve' }));

    await waitFor(() =>
      expect(moderatorClient.patch).toHaveBeenCalledWith('/polls/custom-entries/e1', {
        status: 'APPROVED',
      }),
    );
  });

  it('surfaces an error instead of silently doing nothing when moderating an entry fails (#45)', async () => {
    const pendingEntry = { id: 'e1', label: 'My idea', status: 'PENDING' };
    const customPoll = { ...poll, allow_custom_entries: true, custom_entries: [pendingEntry] };
    moderatorClient.get.mockImplementation((path: string) => {
      if (path === '/polls') return Promise.resolve({ data: [customPoll] });
      if (path === '/polls/p1/custom-entries') return Promise.resolve({ data: [pendingEntry] });
      return Promise.resolve({ data: [] });
    });
    moderatorClient.patch.mockRejectedValue({
      response: { data: { error: 'Only pending entries can be moderated' } },
    });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /pending entries/ }));
    expect(await screen.findByText('My idea')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'approve' }));

    expect(await screen.findByText('Only pending entries can be moderated')).toBeInTheDocument();
  });

  it('creates a poll', async () => {
    moderatorClient.get.mockResolvedValue({ data: [] });
    moderatorClient.post.mockResolvedValue({ data: { id: 'p2' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '+ new poll' }));
    expect(screen.getByText('new poll')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.post).toHaveBeenCalledWith('/polls', expect.any(Object)),
    );
  });

  it('edits a poll', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    moderatorClient.put.mockResolvedValue({ data: poll });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[0]!);
    expect(screen.getByText('edit poll')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.put).toHaveBeenCalledWith('/polls/p1', expect.any(Object)),
    );
  });

  it('renames a poll option inline', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    moderatorClient.patch.mockResolvedValue({ data: { id: 'o1', label: 'Renamed' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[1]!);
    const inlineInputs = screen.getAllByRole('textbox');
    fireEvent.change(inlineInputs[inlineInputs.length - 1]!, { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.patch).toHaveBeenCalledWith('/polls/options/o1', expect.any(Object)),
    );
  });

  it('creates an option with a cropped image in one request (#622)', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [poll] : [] }),
    );
    moderatorClient.post.mockResolvedValue({ data: { id: 'o2' } });
    uploadImage.mockResolvedValue('/api/uploads/new.webp');

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.change(await screen.findByLabelText('New option image for Best runner'), {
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
      expect(moderatorClient.post).toHaveBeenCalledWith('/polls/p1/options', {
        label: 'Runner B',
        image_url: '/api/uploads/new.webp',
      }),
    );
    // The staged image is cleared with the text, so the next option starts empty.
    expect(screen.queryByAltText('New option preview')).toBeNull();
  });

  it('shows, sets, and clears an option image (#622)', async () => {
    const imaged = {
      ...poll,
      options: [
        { id: 'o1', label: 'Runner A', votes_cents: 0, image_url: '/api/uploads/old.webp' },
      ],
    };
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [imaged] : [] }),
    );
    moderatorClient.patch.mockResolvedValue({ data: {} });
    uploadImage.mockResolvedValue('/api/uploads/new.webp');

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    // The picture shows in the polls page list, beside the option.
    expect(await screen.findByAltText('Runner A')).toHaveAttribute('src', '/api/uploads/old.webp');

    fireEvent.click(screen.getAllByRole('button', { name: 'edit' })[1]!);
    fireEvent.change(screen.getByLabelText('Option image'), {
      target: { files: [new File(['x'], 'runner.png', { type: 'image/png' })] },
    });
    stubCanvas();
    await confirmCrop();
    expect(await screen.findByAltText('Option preview')).toHaveAttribute(
      'src',
      '/api/uploads/new.webp',
    );
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(moderatorClient.patch).toHaveBeenCalledWith('/polls/options/o1', {
        label: 'Runner A',
        image_url: '/api/uploads/new.webp',
      }),
    );

    // Clearing sends null, which deletes the replaced upload on the server.
    moderatorClient.patch.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'edit' })[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'remove image' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(moderatorClient.patch).toHaveBeenCalledWith('/polls/options/o1', {
        label: 'Runner A',
        image_url: null,
      }),
    );
  });

  it('shows the pictures of the other options beside the crop (#615)', async () => {
    const imaged = {
      ...poll,
      options: [
        { id: 'o1', label: 'Runner A', votes_cents: 0, image_url: '/api/uploads/a.webp' },
        { id: 'o2', label: 'Runner B', votes_cents: 0, image_url: null },
      ],
    };
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? [imaged] : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    // Edit Runner B and open its crop: Runner A's picture is in the dialog strip.
    const editBtns = await screen.findAllByRole('button', { name: 'edit' });
    fireEvent.click(editBtns[2]!);
    fireEvent.change(screen.getByLabelText('Option image'), {
      target: { files: [new File(['x'], 'runner.png', { type: 'image/png' })] },
    });
    stubCanvas();
    await loadCropPicture();
    const crop = screen
      .getByRole('group', { name: /square crop frame/i })
      .closest('[data-feedback-overlay]')!;
    expect(within(crop as HTMLElement).getByAltText('Runner A')).toHaveAttribute(
      'src',
      '/api/uploads/a.webp',
    );
  });

  it('filters polls to the selected Event', async () => {
    localStorage.setItem('moderator_event_filter', 'e1');
    const rows = [
      { ...poll, id: 'p1', title: 'Best runner', channel_id: null, event_id: 'e1' },
      { ...poll, id: 'p2', title: 'Other Event poll', channel_id: null, event_id: 'e2' },
    ];
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/polls' ? rows : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorPolls />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Best runner')).toBeInTheDocument();
    expect(screen.queryByText('Other Event poll')).not.toBeInTheDocument();
  });
});
