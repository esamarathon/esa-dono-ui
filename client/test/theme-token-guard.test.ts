import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Theme-token coverage guard (#198): hard-coded colours in client/src rot the
 * token layer — they stay dark-first and break light mode and seasonal themes.
 * Everything outside the allowlist must use semantic tokens (var(--…) from
 * index.css) or named Tailwind utilities mapped to them.
 */
// vitest runs with the client workspace as cwd (npm run test --workspace client)
const CLIENT_DIR = process.cwd();
const SCAN_ROOTS = [join(CLIENT_DIR, 'src'), join(CLIENT_DIR, 'tailwind.config.ts')];

/** The two places allowed to hold literal colours: the token layer itself. */
const ALLOWLIST = new Set([join('src', 'index.css'), 'tailwind.config.ts']);

const SCANNED_EXTENSIONS = new Set(['.ts', '.tsx', '.css']);

function listFiles(path: string, out: string[] = []): string[] {
  if (statSync(path).isFile()) {
    out.push(path);
    return out;
  }
  for (const entry of readdirSync(path)) {
    if (entry === 'node_modules') continue;
    listFiles(join(path, entry), out);
  }
  return out;
}

/**
 * Blank out line and block comments (and their contents) so issue references
 * like `#238` in prose are not read as colour literals. String literals stay
 * intact — a colour in a string is a real violation.
 */
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  let inString: string | null = null;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') {
        out += next ?? '';
        i += 2;
        continue;
      }
      if (c === inString) inString = null;
      i += 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      inString = c;
      out += c;
      i += 1;
      continue;
    }
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** `#fff` / `#ffff` / `#ffffff` / `#ffffffff`; issue refs like `(#238)` are prose. */
const HEX_COLOR =
  /(?:^|[^\w(])(#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))(?![0-9a-fA-F])/;
/** `rgb(1, 2, 3)` / `rgba(…)` / `hsl(…)` with literal arguments (var() is fine). */
const FN_COLOR = /\b(?:rgba?|hsla?)\(\s*[0-9]/;

interface Violation {
  file: string;
  kind: 'hex' | 'function';
  line: number;
  text: string;
}

function scan(source: string, file: string): Violation[] {
  const violations: Violation[] = [];
  stripComments(source)
    .split('\n')
    .forEach((line, index) => {
      const hex = HEX_COLOR.exec(line);
      if (hex) {
        violations.push({ file, kind: 'hex', line: index + 1, text: line.trim() });
      } else if (FN_COLOR.test(line)) {
        violations.push({ file, kind: 'function', line: index + 1, text: line.trim() });
      }
    });
  return violations;
}

describe('theme token coverage', () => {
  it('has no hard-coded colours outside the token layer', () => {
    const files = SCAN_ROOTS.flatMap((root) => listFiles(root)).filter((f) =>
      SCANNED_EXTENSIONS.has(f.slice(f.lastIndexOf('.'))),
    );
    const violations = files
      .filter((f) => !ALLOWLIST.has(relative(CLIENT_DIR, f).split(sep).join('/')))
      .flatMap((f) => scan(readFileSync(f, 'utf8'), relative(CLIENT_DIR, f)));

    expect(
      violations.map((v) => `${v.file}:${v.line} [${v.kind}] ${v.text}`).join('\n'),
      'use semantic tokens from src/index.css (or mapped Tailwind utilities) instead of literal colors',
    ).toBe('');
  });
});
