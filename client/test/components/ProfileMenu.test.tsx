import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ProfileMenu from '../../src/components/ProfileMenu';
import type { DonorWallet } from '../../src/types';

const donor: DonorWallet = {
  id: 'd1',
  email: 'alice@example.com',
  balance_remaining: 1000,
  total_donated: 5000,
  role: 'USER',
  donations: [],
  reward_claims: [],
  poll_votes: [],
  fund_contributions: [],
  custom_entries: [],
};

function renderMenu(props: Parameters<typeof ProfileMenu>[0] = { donor: null, onLogout: vi.fn() }) {
  return render(
    <MemoryRouter>
      <ProfileMenu {...props} />
    </MemoryRouter>,
  );
}

function trigger() {
  return screen.getByRole('button', { name: 'account menu' });
}

describe('ProfileMenu', () => {
  it('keeps the theme settings behind the profile icon (#344)', () => {
    renderMenu();
    expect(screen.queryByRole('combobox', { name: 'color mode' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'theme variant' })).toBeNull();

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger());

    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('combobox', { name: 'color mode' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'theme variant' })).toBeInTheDocument();
  });

  it('shows the login entry to a signed-out visitor', () => {
    renderMenu();
    fireEvent.click(trigger());

    expect(screen.getByRole('link', { name: 'login' })).toHaveAttribute('href', '/wallet');
    expect(screen.queryByText('Logged in as')).toBeNull();
  });

  it('offers the same account features on every screen, staff included (#467)', () => {
    renderMenu({ donor: { ...donor, role: 'ADMIN' }, onLogout: vi.fn() });
    fireEvent.click(trigger());

    expect(screen.getByRole('combobox', { name: 'color mode' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'theme variant' })).toBeInTheDocument();
    expect(screen.getByText('Logged in as')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Wallet' })).toBeInTheDocument();
    expect(screen.getByText('Moderate')).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Logout')).toBeInTheDocument();
  });

  it('toggles the dropdown open and closed', () => {
    renderMenu({ donor, onLogout: vi.fn() });
    expect(screen.queryByText('Wallet')).toBeNull();

    fireEvent.click(trigger());
    expect(screen.getByText('Wallet')).toBeInTheDocument();
    expect(screen.getByText('Logout')).toBeInTheDocument();

    fireEvent.click(trigger());
    expect(screen.queryByText('Wallet')).toBeNull();
  });

  it('calls onLogout when the logout button is clicked', () => {
    const onLogout = vi.fn();
    renderMenu({ donor, onLogout });

    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Logout'));

    expect(onLogout).toHaveBeenCalled();
  });

  it('offers logout next to login when only a staff key is stored', () => {
    const onLogout = vi.fn();
    renderMenu({ donor: null, staffKey: true, onLogout });

    fireEvent.click(trigger());
    expect(screen.getByRole('link', { name: 'login' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Logout'));

    expect(onLogout).toHaveBeenCalled();
  });

  it('stays open and says so when the logout fails', async () => {
    renderMenu({ donor, onLogout: vi.fn().mockRejectedValue(new Error('offline')) });

    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Logout'));

    expect(await screen.findByRole('alert')).toHaveTextContent(/still logged in/i);
    expect(screen.getByText('Logout')).toBeInTheDocument();
  });

  it('shows the moderate link for a moderator', () => {
    renderMenu({ donor: { ...donor, role: 'MODERATOR' }, onLogout: vi.fn() });

    fireEvent.click(trigger());
    expect(screen.getByText('Moderate')).toBeInTheDocument();
    expect(screen.queryByText('Admin')).toBeNull();
  });

  it('shows both moderate and admin links for an admin', () => {
    renderMenu({ donor: { ...donor, role: 'ADMIN' }, onLogout: vi.fn() });

    fireEvent.click(trigger());
    expect(screen.getByText('Moderate')).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
  });

  it('closes on Escape key', () => {
    renderMenu({ donor, onLogout: vi.fn() });

    fireEvent.click(trigger());
    expect(screen.getByText('Wallet')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Wallet')).toBeNull();
  });
});
