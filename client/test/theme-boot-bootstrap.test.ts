import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/**
 * The pre-paint script in client/index.html (#198, #449) is the one piece of
 * theme logic that cannot import src/lib: it runs before the bundle. This guard
 * boots the real script from the real file, so it cannot drift from
 * src/lib/themeBoot.ts and the variant defaults unnoticed.
 */
// vitest runs with the client workspace as cwd (npm run test --workspace client)
const INDEX_HTML = join(process.cwd(), 'index.html');

function bootScript(): string {
  const match = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(INDEX_HTML, 'utf8'));
  if (!match?.[1]) throw new Error('index.html has no inline boot script');
  return match[1];
}

/** Run index.html's script against the real document, as the browser would. */
function boot(prefersLight = false) {
  const root = document.documentElement;
  for (const attribute of ['theme', 'season', 'variant']) root.removeAttribute(`data-${attribute}`);
  const matchMedia = vi.fn(() => ({ matches: prefersLight }));
  runInNewContext(bootScript(), { document, localStorage, window: { matchMedia } });
  return root;
}

describe('pre-paint theme boot (#198, #449)', () => {
  beforeEach(() => localStorage.clear());

  it('paints the dark base theme on a first visit', () => {
    const root = boot();
    expect(root.dataset.theme).toBe('dark');
    expect(root.getAttribute('data-season')).toBeNull();
    expect(root.getAttribute('data-variant')).toBeNull();
  });

  it('follows the stored mode and the OS preference', () => {
    localStorage.setItem('dono_theme_mode', 'light');
    expect(boot(false).dataset.theme).toBe('light');
    localStorage.setItem('dono_theme_mode', 'system');
    expect(boot(true).dataset.theme).toBe('light');
    expect(boot(false).dataset.theme).toBe('dark');
  });

  it('marks the colorblind variant before first paint', () => {
    localStorage.setItem('dono_theme_variant', 'colorblind');
    expect(boot().dataset.variant).toBe('colorblind');
  });

  it('replays the recorded season, so a seasonal visit paints seasonal at once', () => {
    localStorage.setItem('dono_theme_variant', 'seasonal');
    localStorage.setItem(
      'dono_theme_boot',
      JSON.stringify({ variant: 'seasonal', season: 'winter' }),
    );
    const root = boot();
    expect(root.dataset.season).toBe('winter');
    expect(root.dataset.theme).toBe('dark');

    localStorage.setItem(
      'dono_theme_boot',
      JSON.stringify({ variant: 'seasonal', season: 'summer' }),
    );
    expect(boot().dataset.season).toBe('summer');
  });

  it('defaults to the seasonal variant, whose recording it can replay', () => {
    localStorage.setItem(
      'dono_theme_boot',
      JSON.stringify({ variant: 'seasonal', season: 'winter' }),
    );
    expect(boot().dataset.season).toBe('winter');
  });

  it('never replays a recording made for another variant', () => {
    localStorage.setItem('dono_theme_variant', 'seasonal');
    localStorage.setItem(
      'dono_theme_boot',
      JSON.stringify({ variant: 'default', season: 'winter' }),
    );
    expect(boot().getAttribute('data-season')).toBeNull();
  });

  it('treats a junk variant as the seasonal default', () => {
    localStorage.setItem('dono_theme_variant', 'neon');
    localStorage.setItem(
      'dono_theme_boot',
      JSON.stringify({ variant: 'seasonal', season: 'summer' }),
    );
    expect(boot().dataset.season).toBe('summer');
  });

  it('ignores a junk recording without losing the resolved mode', () => {
    localStorage.setItem('dono_theme_mode', 'light');
    for (const raw of ['{', 'null', '{"variant":"seasonal","season":"autumn"}']) {
      localStorage.setItem('dono_theme_boot', raw);
      const root = boot();
      expect(root.getAttribute('data-season')).toBeNull();
      expect(root.dataset.theme).toBe('light');
    }
  });

  it('still paints a mode when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(boot().dataset.theme).toBe('dark');
    } finally {
      vi.restoreAllMocks();
    }
  });
});
