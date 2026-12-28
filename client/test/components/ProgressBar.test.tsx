import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, act } from '@testing-library/react';
import ProgressBar from '../../src/components/ProgressBar';

describe('ProgressBar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the progress bar', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} />);
    const bar = container.querySelector('[data-testid="progress-fill"]') as HTMLElement;
    expect(bar).toBeDefined();
    expect(bar.style.width).toBe('50%');
  });

  it('caps at 100%', () => {
    const { container } = render(<ProgressBar value={15000} max={10000} />);
    const bar = container.querySelector('[data-testid="progress-fill"]') as HTMLElement;
    expect(bar.style.width).toBe('100%');
  });

  it('shows label when provided', () => {
    render(<ProgressBar value={5000} max={10000} label="$50 of $100" />);
    expect(screen.getByText('$50 of $100')).toBeDefined();
  });

  it('does not show label when not provided', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} />);
    expect(container.querySelector('.flex.justify-between')).toBeNull();
  });

  it('handles zero max', () => {
    const { container } = render(<ProgressBar value={0} max={0} />);
    const bar = container.querySelector('[data-testid="progress-fill"]') as HTMLElement;
    expect(bar.style.width).toBe('0%');
  });

  it('does not animate on initial render', () => {
    render(<ProgressBar value={5000} max={10000} />);
    expect(screen.queryByTestId('progress-animation')).toBeNull();
  });

  it('triggers coin and plus animation when value increases', () => {
    const { rerender } = render(<ProgressBar value={5000} max={10000} />);

    // Value increases by $20 (2000 cents)
    rerender(<ProgressBar value={7000} max={10000} />);

    const animationContainer = screen.getByTestId('progress-animation');
    expect(animationContainer).toBeDefined();
    expect(screen.getByText('+$20')).toBeDefined();

    // Fast-forward past animation timeout (1200ms)
    act(() => {
      vi.advanceTimersByTime(1300);
    });

    expect(screen.queryByTestId('progress-animation')).toBeNull();
  });

  it('does not trigger animation when value decreases', () => {
    const { rerender } = render(<ProgressBar value={5000} max={10000} />);

    rerender(<ProgressBar value={4000} max={10000} />);
    expect(screen.queryByTestId('progress-animation')).toBeNull();
  });

  it('honors animateOnChange=false', () => {
    const { rerender } = render(<ProgressBar value={5000} max={10000} animateOnChange={false} />);

    rerender(<ProgressBar value={7000} max={10000} animateOnChange={false} />);
    expect(screen.queryByTestId('progress-animation')).toBeNull();
  });

  it('shows a donation-impact preview overlay when previewPct exceeds the current fill (#52)', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} previewPct={75} />);
    const preview = container.querySelector('[data-testid="progress-preview"]') as HTMLElement;
    expect(preview).toBeDefined();
    expect(preview.style.width).toBe('75%');
  });

  it('does not show a preview overlay when previewPct is at or below the current fill', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} previewPct={50} />);
    expect(container.querySelector('[data-testid="progress-preview"]')).toBeNull();
  });

  it('does not show a preview overlay when previewPct is omitted', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} />);
    expect(container.querySelector('[data-testid="progress-preview"]')).toBeNull();
  });

  it('keeps the flat track by default (#507)', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} />);
    const track = container.querySelector('[data-testid="progress-track"]') as HTMLElement;
    expect(track.style.boxShadow).toBe('');
  });

  it('outlines the bar and the end of its fill, but not in a status colour or an empty glow', () => {
    const { rerender } = render(<ProgressBar value={50} max={100} />);
    expect(screen.getByTestId('progress-track')).toHaveClass('outline-[var(--bar-edge)]');
    expect(screen.getByTestId('progress-fill').style.boxShadow).toBe(
      'inset -1px 0 var(--bar-edge)',
    );
    rerender(<ProgressBar value={50} max={100} fillColor="var(--danger-text)" />);
    expect(screen.getByTestId('progress-track')).not.toHaveClass('outline-[var(--bar-edge)]');
    expect(screen.getByTestId('progress-fill').style.boxShadow).toBe('');
    rerender(<ProgressBar value={0} max={100} emptyGlow />);
    expect(screen.getByTestId('progress-track')).not.toHaveClass('outline-[var(--bar-edge)]');
  });

  it('draws a shadowed trough when shadowedTrack is set (#507)', () => {
    const { container } = render(<ProgressBar value={0} max={0} shadowedTrack />);
    const track = container.querySelector('[data-testid="progress-track"]') as HTMLElement;
    expect(track.style.boxShadow).toBe('var(--trough-shadow)');
    expect(track.style.background).toBe('var(--trough-bg)');
    const fill = container.querySelector('[data-testid="progress-fill"]') as HTMLElement;
    expect(fill.style.width).toBe('0%');
  });

  it('keeps the default preview overlay without shadowedTrack', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} previewPct={75} />);
    const preview = container.querySelector('[data-testid="progress-preview"]') as HTMLElement;
    expect(preview.className).toContain('animate-preview-pulse');
    expect(preview.className).not.toContain('animate-preview-pulse-strong');
    expect(preview.style.opacity).toBe('0.35');
  });

  it('strengthens the preview overlay over a shadowed trough (#507)', () => {
    const { container } = render(
      <ProgressBar value={5000} max={10000} previewPct={75} shadowedTrack />,
    );
    const preview = container.querySelector('[data-testid="progress-preview"]') as HTMLElement;
    expect(preview.className).toContain('animate-preview-pulse-strong');
    expect(preview.style.opacity).toBe('0.7');
    expect(preview.style.boxShadow).toContain('inset 0 0 0 1px');
  });

  it('clamps previewPct to 100', () => {
    const { container } = render(<ProgressBar value={5000} max={10000} previewPct={140} />);
    const preview = container.querySelector('[data-testid="progress-preview"]') as HTMLElement;
    expect(preview.style.width).toBe('100%');
  });

  it('takes a fill colour, so an over-budget pool bar can use the danger colour (#517)', () => {
    const { container } = render(<ProgressBar value={2500} max={500} fillColor="var(--danger)" />);
    const fill = container.querySelector('[data-testid="progress-fill"]') as HTMLElement;
    expect(fill.style.background).toBe('var(--danger)');
  });

  it('glows the inside of an empty trough on request, and only then (#517)', () => {
    const glowing = render(<ProgressBar value={0} max={10000} emptyGlow />);
    const glow = glowing.container.querySelector('[data-testid="progress-glow"]') as HTMLElement;
    // Light only at the trough's edge over a faint fill, the middle kept dark,
    // so an empty bar can never read as a filled one (#529); no halo on the bar.
    expect(glow.style.boxShadow).toBe(
      'inset 0 0 0 1.5px rgb(var(--glow-empty) / 0.8), inset 0 0 6px rgb(var(--glow-empty) / 0.45)',
    );
    expect(glow.style.background).toBe('rgb(var(--glow-empty) / 0.06)');
    expect(glow.className).toContain('animate-pool-glow');
    const glowingTrack = glowing.container.querySelector(
      '[data-testid="progress-track"]',
    ) as HTMLElement;
    expect(glowingTrack.style.boxShadow).toBe('');
    expect(glowingTrack.style.background).toBe('var(--well)');
    glowing.unmount();

    const plain = render(<ProgressBar value={0} max={10000} />);
    expect(plain.container.querySelector('[data-testid="progress-glow"]')).toBeNull();
  });

  it('keeps the glow static under prefers-reduced-motion (#529, #576 b)', () => {
    // Under reduced motion the pulse class applies no animation at all: the
    // keyframes and the class live inside the no-preference media query in the
    // token layer (checked here the way the token guard checks colours), so the
    // glow sits at its steady opacity from the start.
    const css = readFileSync('src/index.css', 'utf8');
    const guardAt = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    const keyframesAt = css.indexOf('@keyframes pool-glow-pulse');
    const classAt = css.indexOf('.animate-pool-glow');
    expect(guardAt).toBeGreaterThan(-1);
    expect(keyframesAt).toBeGreaterThan(guardAt);
    expect(classAt).toBeGreaterThan(keyframesAt);
  });
});
