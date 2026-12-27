import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import InfoTip from '../../src/components/InfoTip';

const TEXT =
  'We use your email to identify your donation, take payment through Stripe, and send your donation email — the link in it unlocks your wallet. We never use it for marketing, never sell it, and share it only with Stripe.';

describe('InfoTip', () => {
  it('exposes the tooltip text as the aria-label and keeps the tooltip non-interactive', () => {
    render(<InfoTip text={TEXT} />);
    expect(screen.getByLabelText(TEXT)).toBeInTheDocument();
    expect(screen.getByRole('tooltip')).toHaveTextContent(TEXT);
    // No link: the tooltip must never trap the cursor.
    expect(screen.getByRole('tooltip').className).toContain('pointer-events-none');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('hosts a clickable link whose label extends the aria-label (#81)', () => {
    render(<InfoTip text={TEXT} link={{ href: '/help#your-data-gdpr', label: 'More in Help' }} />);
    const link = screen.getByRole('link', { name: 'More in Help' });
    expect(link).toHaveAttribute('href', '/help#your-data-gdpr');
    expect(screen.getByLabelText(`${TEXT} More in Help`)).toBeInTheDocument();
    // A hosted link must be reachable with the pointer once the tooltip is
    // shown — but while hidden the tooltip never traps a click on what sits
    // behind it (#575 review: the invisible box overlapped the Edit buttons).
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.className).toContain('pointer-events-none');
    expect(tooltip.className).toContain('group-hover:pointer-events-auto');
    expect(tooltip).toHaveTextContent('More in Help');
    // The pointer crosses the gap to the icon inside the tooltip's own box: a
    // margin there would end the hover before it reaches the link.
    expect(tooltip.className).toMatch(/\bpb-1\.5\b/);
    expect(tooltip.className).not.toMatch(/\bm[bt]-/);
    // Tabbing from the icon to the link keeps the tooltip open.
    expect(tooltip.className).toContain('group-focus-within:opacity-100');
  });

  it('opens below the icon when asked, so a bar above cannot cover it (#575)', () => {
    render(<InfoTip text={TEXT} below />);
    expect(screen.getByRole('tooltip')).toHaveClass('top-full');
    expect(screen.getByRole('tooltip')).not.toHaveClass('bottom-full');
  });

  it('explains its own content instead of an icon, which stays readable', () => {
    render(<InfoTip text={TEXT}>Donation $5.00</InfoTip>);
    const trigger = screen.getByRole('group');
    expect(trigger).toHaveTextContent('Donation $5.00');
    expect(trigger).toHaveAccessibleDescription(TEXT);
    expect(trigger).not.toHaveAttribute('aria-label');
    expect(screen.getByRole('tooltip')).toHaveClass('left-0');
  });
});
