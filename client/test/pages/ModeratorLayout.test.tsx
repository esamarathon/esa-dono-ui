import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const getDonor = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());

vi.mock('../../src/api/donor', () => ({ getDonor, getSession }));

const moderatorClient = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient }));
vi.mock('../../src/api/staffKeys');

import client from '../../src/api/client';
import { validateModeratorKey } from '../../src/api/staffKeys';
import ModeratorLayout from '../../src/pages/moderator/ModeratorLayout';

describe('ModeratorLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    moderatorClient.get.mockResolvedValue({ data: [] });
    vi.mocked(validateModeratorKey).mockResolvedValue('valid');
    // The staff shell renders the site nav bar (#467), which probes the donor
    // session for its account menu.
    getSession.mockResolvedValue({ authenticated: false });
  });

  it('shows the login gate when there is no key or session', async () => {
    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    expect(await screen.findByText('moderator login')).toBeInTheDocument();
    expect(validateModeratorKey).not.toHaveBeenCalled();
  });

  it('renders the nav when a stored moderator key validates', async () => {
    localStorage.setItem('moderator_key', 'secret');
    localStorage.setItem('moderator_sidebar_collapsed', '0');

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    expect(await screen.findByText('dashboard')).toBeInTheDocument();
    expect(validateModeratorKey).toHaveBeenCalledWith('secret');
  });

  it('grants access for a MODERATOR-role donor session', async () => {
    localStorage.setItem('donor_session_active', '1');
    localStorage.setItem('moderator_sidebar_collapsed', '0');
    getDonor.mockResolvedValue({ role: 'MODERATOR' });

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    expect(await screen.findByText('dashboard')).toBeInTheDocument();
    expect(validateModeratorKey).not.toHaveBeenCalled();
  });

  it('logs in via the key entry form and persists the key only after validation', async () => {
    localStorage.setItem('moderator_sidebar_collapsed', '0');

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    const input = await screen.findByPlaceholderText('Enter moderator key');
    fireEvent.change(input, { target: { value: 'mykey' } });
    fireEvent.click(screen.getByRole('button', { name: 'login' }));

    expect(await screen.findByText('dashboard')).toBeInTheDocument();
    expect(validateModeratorKey).toHaveBeenCalledWith('mykey');
    expect(localStorage.getItem('moderator_key')).toBe('mykey');
  });

  it('shows an error when login is attempted without a key', async () => {
    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'login' }));
    expect(screen.getByText('Enter moderator key')).toBeInTheDocument();
  });

  it('keeps the login form with an inline error when the key is rejected', async () => {
    localStorage.setItem('moderator_sidebar_collapsed', '0');
    vi.mocked(validateModeratorKey).mockResolvedValue('invalid');

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    const input = await screen.findByPlaceholderText('Enter moderator key');
    fireEvent.change(input, { target: { value: 'totally-wrong-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'login' }));

    expect(await screen.findByText('Invalid key')).toBeInTheDocument();
    expect(localStorage.getItem('moderator_key')).toBeNull();
    expect(screen.getByText('moderator login')).toBeInTheDocument();
    expect(screen.queryByText('dashboard')).toBeNull();
  });

  it('keeps the login form with an inline error when the key cannot be verified', async () => {
    vi.mocked(validateModeratorKey).mockRejectedValue(new Error('network down'));

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    const input = await screen.findByPlaceholderText('Enter moderator key');
    fireEvent.change(input, { target: { value: 'mykey' } });
    fireEvent.click(screen.getByRole('button', { name: 'login' }));

    expect(await screen.findByText('Could not verify the key. Try again.')).toBeInTheDocument();
    expect(localStorage.getItem('moderator_key')).toBeNull();
    expect(screen.queryByText('dashboard')).toBeNull();
  });

  it('clears a stored key the server rejects and shows the login form on load', async () => {
    localStorage.setItem('moderator_key', 'stale-key');
    localStorage.setItem('moderator_sidebar_collapsed', '0');
    vi.mocked(validateModeratorKey).mockResolvedValue('invalid');

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    expect(await screen.findByText('moderator login')).toBeInTheDocument();
    expect(validateModeratorKey).toHaveBeenCalledWith('stale-key');
    expect(localStorage.getItem('moderator_key')).toBeNull();
    expect(screen.queryByText('dashboard')).toBeNull();
  });

  it('offers event and channel filters in the location bar', async () => {
    localStorage.setItem('moderator_key', 'secret');
    localStorage.setItem('moderator_sidebar_collapsed', '0');
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/channels'
            ? [{ id: 'c1', name: 'Main', event_id: 'e1', is_active: true }]
            : path === '/events'
              ? [{ id: 'e1', name: 'Summer', is_active: true }]
              : [],
      }),
    );

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    const eventFilter = await screen.findByLabelText('event filter');
    expect(screen.getByLabelText('channel filter')).toBeInTheDocument();
    // Event selects: the selection is persisted like the Channel filter.
    fireEvent.change(eventFilter, { target: { value: 'e1' } });
    expect(localStorage.getItem('moderator_event_filter')).toBe('e1');
  });

  it('logs out from the account menu and forgets both staff keys', async () => {
    localStorage.setItem('admin_key', 'secret');
    localStorage.setItem('moderator_key', 'secret');
    const post = vi.spyOn(client, 'post').mockResolvedValue({});

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'account menu' }));
    fireEvent.click(screen.getByText('Logout'));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/auth/session/logout'));
    await waitFor(() => expect(localStorage.getItem('admin_key')).toBeNull());
    expect(localStorage.getItem('moderator_key')).toBeNull();
  });

  it('returns to the login gate when another tab logs out', async () => {
    localStorage.setItem('moderator_key', 'secret');

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    await screen.findByRole('button', { name: 'account menu' });
    localStorage.removeItem('moderator_key');
    fireEvent(window, new StorageEvent('storage', { key: 'moderator_key', newValue: null }));

    expect(await screen.findByText('moderator login')).toBeInTheDocument();
  });

  it('renders no home or logout buttons in the sidebar', async () => {
    localStorage.setItem('moderator_key', 'secret');
    localStorage.setItem('moderator_sidebar_collapsed', '0');

    render(
      <MemoryRouter>
        <ModeratorLayout />
      </MemoryRouter>,
    );

    expect(await screen.findByText('dashboard')).toBeInTheDocument();
    // The sidebar footer's "back to home" and "logout" buttons are gone.
    expect(screen.queryByTitle('back to home')).not.toBeInTheDocument();
    expect(screen.queryByTitle('logout')).not.toBeInTheDocument();
  });
});
