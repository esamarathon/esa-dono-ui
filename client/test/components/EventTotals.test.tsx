import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import EventTotals from '../../src/components/EventTotals';
import type { EventTotal } from '../../src/types';

const totals: EventTotal[] = [
  {
    id: 'e1',
    name: 'ESA Summer 2025',
    slug: 'esa-summer-2025',
    is_active: true,
    money_cents: 123456,
    donations: 7,
    channels: [
      {
        id: 'c1',
        name: 'Stream 1',
        slug: 'stream-1',
        is_active: true,
        money_cents: 100000,
        donations: 5,
      },
      {
        id: 'c2',
        name: 'Stream 2',
        slug: 'stream-2',
        is_active: false,
        money_cents: 23456,
        donations: 2,
      },
    ],
  },
  {
    id: 'e2',
    name: 'ESA Winter 2024',
    slug: 'esa-winter-2024',
    is_active: false,
    money_cents: 5,
    donations: 1,
    channels: [],
  },
];

describe('EventTotals', () => {
  it('renders the money total and donation count per Event and per Channel', () => {
    render(<EventTotals totals={totals} />);

    expect(screen.getByText('ESA Summer 2025')).toBeInTheDocument();
    expect(screen.getByText('Stream 1')).toBeInTheDocument();
    expect(screen.getByText('Stream 2')).toBeInTheDocument();
    expect(screen.getByText('$1234.56')).toBeInTheDocument();
    expect(screen.getByText('$1000.00')).toBeInTheDocument();
    expect(screen.getByText('$234.56')).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    // Header row + 2 Events + 2 Channels.
    expect(rows).toHaveLength(5);
  });

  it('lists inactive Events too (staff history)', () => {
    render(<EventTotals totals={totals} />);

    expect(screen.getByText('ESA Winter 2024')).toBeInTheDocument();
  });

  it('formats money from integer cents', () => {
    render(<EventTotals totals={totals} />);

    expect(screen.getByText('$0.05')).toBeInTheDocument();
  });

  it('renders Event rows only when the stats omit Channels (moderator stats)', () => {
    render(<EventTotals totals={totals.map(({ channels: _channels, ...event }) => event)} />);

    expect(screen.getByText('ESA Summer 2025')).toBeInTheDocument();
    expect(screen.queryByText('Stream 1')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Event' })).toBeInTheDocument();
    // Header row + 2 Events.
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('renders nothing when there are no Events', () => {
    const { container } = render(<EventTotals totals={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
