import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import Help from '../../src/pages/Help';

describe('Help page', () => {
  it('anchors the your data (gdpr) section for the checkout link (#81)', () => {
    render(<Help />);
    expect(document.getElementById('your-data-gdpr')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Your data (GDPR)' })).toBeInTheDocument();
  });

  it('discloses the email promise and the full send list in your data (gdpr) (#81)', () => {
    render(<Help />);
    expect(
      screen.getByText(
        /We never use your email for marketing, never sell it, and share it only with Stripe, our payment processor\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Beyond your donation, we may also email you an auction offer if you win a bid, or a sign-in link if you request one\./,
      ),
    ).toBeInTheDocument();
  });

  it('explains pooled counting instead of a split across categories (#575)', () => {
    render(<Help />);
    expect(screen.getByText('How your donation counts')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Your full donation counts in each category\. A \$25 donation can get \$25 of rewards/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/If you pick no target, it goes to the stream/)).toBeInTheDocument();
    expect(screen.getByText(/Unused reward money doesn/)).toBeInTheDocument();
    expect(screen.queryByText(/split that amount/)).not.toBeInTheDocument();
    // "channel" became "stream" everywhere in the donor copy (#575).
    expect(screen.queryByText(/channel/i)).not.toBeInTheDocument();
  });

  it('explains wallet credit as rare and created by refunds (#575)', () => {
    render(<Help />);
    expect(screen.getByText('Wallet credit')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Most donations don.t create wallet credit\. You get it when a donation is refunded/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Your wallet link stays the same after each donation/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Every donation adds to your wallet credit/)).not.toBeInTheDocument();
  });

  it('covers reversals with Pool credit and never mentions card refunds (#575)', () => {
    render(<Help />);
    expect(screen.getByRole('heading', { name: 'Refunds and reversals' })).toBeInTheDocument();
    expect(screen.getByText(/If a vote, target amount or reward is reversed/)).toHaveTextContent(
      'you get Pool credit',
    );
    expect(screen.getByText(/For refund questions/)).toHaveTextContent('orgs@esamarathon.com');
    expect(
      screen.queryByText(/payment card|original payment method|return of funds/i),
    ).not.toBeInTheDocument();
  });

  it('links the organizers once, from refunds and from your data (#575)', () => {
    render(<Help />);
    const links = screen.getAllByRole('link', { name: 'orgs@esamarathon.com' });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute('href', 'mailto:orgs@esamarathon.com');
    }
  });
});
