import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Text-contrast guard for the over-budget state and the ink on the accent
 * fill (#574). Every theme, season and variant keeps these at WCAG AA (4.5:1):
 * the over-budget error text on the page ground (the category headings) and on
 * the bottom bar, and the selected switch's ink on the accent fill — the #529
 * finding, kept fixed. The error-coloured meter keeps 3:1 on its tinted switch. index.css is the one place literal colours
 * may live (theme-token-guard.test.ts), so the values are read from it: a
 * token change that breaks contrast fails here, in every theme block.
 */

// vitest runs with the client workspace as cwd (npm run test --workspace client)
const css = readFileSync(join(process.cwd(), 'src', 'index.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

type Tokens = Record<string, string>;
type RGB = { r: number; g: number; b: number; a: number };

interface Block {
  order: number;
  specificity: number;
  requires: Array<[string, string]>;
  absent: string[];
  tokens: Tokens;
}

/** Theme blocks (:root and the [data-theme] blocks) in source order. */
const blocks: Block[] = [];
for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selector = (match[1] ?? '').trim();
  if (!selector.startsWith(':root') && !selector.includes('data-theme')) continue;
  const requires = [...selector.matchAll(/\[(data-[\w-]+)=['"]([^'"]+)['"]\]/g)].map(
    (m) => [(m[1] ?? '').slice('data-'.length), m[2] ?? ''] as [string, string],
  );
  const absent = [...selector.matchAll(/:not\(\[(data-[\w-]+)\]\)/g)].map((m) =>
    (m[1] ?? '').slice('data-'.length),
  );
  const tokens: Tokens = {};
  for (const decl of (match[2] ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
    const name = decl[1];
    const value = decl[2];
    if (name && value) tokens[name] = value.trim();
  }
  blocks.push({
    order: blocks.length,
    // Each attribute, :not() and :root counts one (0,1,0) slot.
    specificity:
      (selector.match(/\[/g)?.length ?? 0) +
      (selector.match(/:not\(/g)?.length ?? 0) +
      (selector.startsWith(':root') ? 1 : 0),
    requires,
    absent,
    tokens,
  });
}

interface State {
  name: string;
  theme: string;
  season?: string;
  variant?: string;
}

/** Every theme, season and variant the token layer defines. */
const STATES: State[] = [
  { name: 'dark', theme: 'dark' },
  { name: 'light', theme: 'light' },
  { name: 'dark winter', theme: 'dark', season: 'winter' },
  { name: 'dark summer', theme: 'dark', season: 'summer' },
  { name: 'light winter', theme: 'light', season: 'winter' },
  { name: 'light summer', theme: 'light', season: 'summer' },
  { name: 'dark colorblind', theme: 'dark', variant: 'colorblind' },
  { name: 'light colorblind', theme: 'light', variant: 'colorblind' },
  { name: 'dark winter colorblind', theme: 'dark', season: 'winter', variant: 'colorblind' },
  { name: 'light winter colorblind', theme: 'light', season: 'winter', variant: 'colorblind' },
  { name: 'dark summer colorblind', theme: 'dark', season: 'summer', variant: 'colorblind' },
  { name: 'light summer colorblind', theme: 'light', season: 'summer', variant: 'colorblind' },
];

/** The resolved custom properties of one state: matching blocks, cascade order. */
function tokensFor(state: State): Tokens {
  const lookup = state as unknown as Record<string, unknown>;
  const matched = blocks
    .filter(
      (b) =>
        b.requires.every(([key, value]) => lookup[key] === value) &&
        b.absent.every((key) => lookup[key] === undefined),
    )
    .sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const tokens: Tokens = {};
  for (const block of matched) Object.assign(tokens, block.tokens);
  return tokens;
}

function resolve(expr: string, tokens: Tokens, depth = 0): string {
  if (depth > 5) throw new Error(`var() chain too deep: ${expr}`);
  const match = expr.trim().match(/^var\((--[\w-]+)\)$/);
  if (!match) return expr.trim();
  const name = match[1] ?? '';
  const next = tokens[name];
  if (next === undefined) throw new Error(`unresolved token: ${name}`);
  return resolve(next, tokens, depth + 1);
}

function parseTriplet(expr: string, tokens: Tokens): [number, number, number] {
  const nums = resolve(expr, tokens)
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const r = nums[0] ?? NaN;
  const g = nums[1] ?? NaN;
  const b = nums[2] ?? NaN;
  if (nums.length < 3 || [r, g, b].some((n) => Number.isNaN(n)))
    throw new Error(`not an rgb triplet: ${expr}`);
  return [r, g, b];
}

function parseColor(expr: string, tokens: Tokens): RGB {
  const value = resolve(expr, tokens);
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1] ?? '', 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const fn = value.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const [rgbPart, alphaPart] = (fn[1] ?? '').split('/');
    const [r, g, b] = parseTriplet(rgbPart ?? '', tokens);
    return { r, g, b, a: alphaPart ? parseFloat(alphaPart) : 1 };
  }
  const [r, g, b] = parseTriplet(value, tokens);
  return { r, g, b, a: 1 };
}

/** fg composited over an opaque bg. */
function blend(fg: RGB, bg: RGB): RGB {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function luminance({ r, g, b }: RGB): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('theme contrast guard (#574)', () => {
  for (const state of STATES) {
    it(`keeps over-budget and on-accent text at WCAG AA in ${state.name}`, () => {
      const tokens = tokensFor(state);
      const bg = parseColor('var(--bg)', tokens);
      const [er, eg, eb] = parseTriplet('var(--danger-text-rgb)', tokens);
      const errorText: RGB = { r: er, g: eg, b: eb, a: 1 };
      // Over-budget heading text, and the selected switch's meter in its frame.
      expect(contrast(errorText, bg)).toBeGreaterThanOrEqual(4.5);
      // The donation amount and the summaries in the bottom bar.
      expect(
        contrast(errorText, parseColor('var(--surface-raised)', tokens)),
      ).toBeGreaterThanOrEqual(4.5);
      // Over-budget switch: its meter on the error tint over the page ground.
      const switchGround = blend(parseColor('var(--danger-tint)', tokens), bg);
      expect(contrast(errorText, switchGround)).toBeGreaterThanOrEqual(3);
      // Selected switch ink on the accent fill (the #529 finding).
      expect(
        contrast(parseColor('var(--cta-text)', tokens), parseColor('var(--accent)', tokens)),
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
});
