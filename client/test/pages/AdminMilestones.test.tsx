import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  adminClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

vi.mock('../../src/api/admin', () => ({ default: mocks.adminClient }));

import AdminMilestones from '../../src/pages/admin/AdminMilestones';

const event = {
  id: 'e1',
  name: 'ESA Winter',
  slug: 'esa-winter',
  is_active: true,
  ended_at: null,
};
const channel = { id: 'c1', name: 'Stream 1', slug: 'stream-1', event_id: 'e1', is_active: true };
const milestone = {
  id: 'm1',
  title: 'Charity Milestone',
  amount_cents: 500000,
  is_active: true,
  event_id: 'e1',
  channel_id: null,
};

function serve(data: { milestones?: unknown[]; events?: unknown[]; channels?: unknown[] }) {
  mocks.adminClient.get.mockImplementation((path: string) =>
    Promise.resolve({
      data:
        path === '/milestones'
          ? (data.milestones ?? [])
          : path === '/events'
            ? (data.events ?? [event])
            : path === '/channels'
              ? (data.channels ?? [channel])
              : [],
    }),
  );
}

describe('AdminMilestones', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists milestones with their amount and whose Money total they measure', async () => {
    serve({ milestones: [milestone, { ...milestone, id: 'm2', title: 'Own', channel_id: 'c1' }] });
    render(<AdminMilestones />);
    expect(await screen.findByText('Charity Milestone')).toBeInTheDocument();
    expect(screen.getAllByText('$5000.00')).toHaveLength(2);
    expect(await screen.findByText('event total · ESA Winter')).toBeInTheDocument();
    expect(screen.getByText('channel total · Stream 1')).toBeInTheDocument();
  });

  it('creates an Event milestone in cents', async () => {
    serve({});
    mocks.adminClient.post.mockResolvedValue({ data: milestone });
    render(<AdminMilestones />);
    fireEvent.click(await screen.findByRole('button', { name: '+ new milestone' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Big one' } });
    fireEvent.change(screen.getByLabelText('Amount (dollars)'), { target: { value: '5000' } });
    await waitFor(() => expect(screen.getByLabelText('channel')).toHaveValue('event:e1'));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/milestones', {
        title: 'Big one',
        amount_cents: 500000,
        is_active: true,
        channel_id: null,
        event_id: 'e1',
      }),
    );
  });

  it('edits and deletes a milestone', async () => {
    serve({ milestones: [milestone] });
    mocks.adminClient.put.mockResolvedValue({ data: milestone });
    mocks.adminClient.delete.mockResolvedValue({ data: { success: true } });
    render(<AdminMilestones />);
    fireEvent.click(await screen.findByRole('button', { name: 'edit' }));
    expect(screen.getByText('edit milestone')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('active'));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.put).toHaveBeenCalledWith(
        '/milestones/m1',
        expect.objectContaining({ is_active: false, amount_cents: 500000 }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'delete' }));
    await waitFor(() => expect(mocks.adminClient.delete).toHaveBeenCalledWith('/milestones/m1'));
  });

  it('is read-only for an ended Event', async () => {
    serve({ milestones: [milestone], events: [{ ...event, ended_at: '2026-12-01T00:00:00Z' }] });
    render(<AdminMilestones />);
    expect(await screen.findByText('Charity Milestone')).toBeInTheDocument();
    expect(await screen.findByText('event ended · read-only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'delete' })).not.toBeInTheDocument();
  });
});
