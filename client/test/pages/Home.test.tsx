import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Home from '../../src/pages/Home';
import { ThemeProvider } from '../../src/context/ThemeContext';

vi.mock('../../src/api/events', () => ({
  getPublicEvent: vi.fn(),
  getPublicEvents: vi.fn().mockResolvedValue([]),
}));

function renderHome() {
  return render(
    <MemoryRouter>
      <Home />
    </MemoryRouter>,
  );
}

describe('Home page', () => {
  it('shows the static hero: name, description, logo and the donate CTA', () => {
    renderHome();

    expect(screen.getByRole('heading', { name: 'ESA Charity Marathon' })).toBeInTheDocument();
    expect(
      screen.getByText(/A charity speedrunning channel raising money for a great cause/),
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'ESA emblem' })).toHaveAttribute(
      'src',
      '/brand/emblem-dark.svg',
    );
    expect(screen.getByRole('link', { name: 'Donate now' })).toHaveAttribute('href', '/donate');
  });

  it('shows the light-background emblem in light mode (#198)', () => {
    localStorage.setItem('dono_theme_mode', 'light');
    // A standard-opt-out donor sees the base emblem, never a season kit (#402).
    localStorage.setItem('dono_theme_variant', 'default');
    render(
      <MemoryRouter>
        <ThemeProvider>
          <Home />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('img', { name: 'ESA emblem' })).toHaveAttribute(
      'src',
      '/brand/emblem-light.svg',
    );
    localStorage.removeItem('dono_theme_mode');
    localStorage.removeItem('dono_theme_variant');
  });

  it('shows no raised amount, progress bar or "% of target" (#148)', () => {
    const { container } = renderHome();

    expect(screen.queryByText(/Raised/)).not.toBeInTheDocument();
    expect(screen.queryByText(/% of target/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$[\d,]+/)).not.toBeInTheDocument();
    expect(container.querySelector('canvas, progress, [role="progressbar"]')).toBeNull();
  });
});
