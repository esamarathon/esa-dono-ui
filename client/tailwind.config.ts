import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Named utilities map to SEMANTIC theme tokens (defined in
        // src/index.css), not literal brand hex, so text and fills flip with
        // the light/dark mode (#198). The literal brand palette lives in
        // index.css; literal colours left here are brand constants that never
        // flip (unused utilities kept for parity with the palette).
        'off-white': 'rgb(var(--text-rgb) / <alpha-value>)', // primary text
        ink: 'rgb(var(--ink-rgb) / <alpha-value>)', // text on accent fills
        'dark-gray': 'rgb(var(--ink-rgb) / <alpha-value>)', // alias kept for existing classes
        purple: 'rgb(115 78 158 / <alpha-value>)',
        'd-purple': '#5f4082',
        'd-yellow': 'rgb(var(--accent-text-rgb) / <alpha-value>)', // accent text
        yellow: 'rgb(var(--warn-text-rgb) / <alpha-value>)',
        green: 'rgb(var(--ok-text-rgb) / <alpha-value>)',
        'green-pale': '#d0f2dc',
        red: 'rgb(var(--danger-text-rgb) / <alpha-value>)',
        'pink-pale': '#ff76a4',
        // Tick Cream: static reference values (semantic token from index.css)
        'static-value': 'var(--static-value)',
      },
      fontFamily: {
        display: ['"Bebas Neue Pro"', '"Oswald BTRL"', '"Arial Narrow"', 'sans-serif'],
        body: ['"Cabin BTRL"', 'system-ui', 'sans-serif'],
        data: ['"Barlow Condensed BTRL"', '"Oswald BTRL"', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', '"Roboto Mono"', 'Menlo', 'monospace'],
      },
      // One step up from Tailwind's default scale: most of the UI is set in
      // text-sm/text-xs, and the condensed families (Barlow Condensed, Bebas)
      // read about a size smaller than their pixel value. Text only; rem-based
      // spacing and layout widths are unchanged.
      fontSize: {
        xs: ['0.875rem', { lineHeight: '1.25rem' }], // 14px (was 12px)
        sm: ['1rem', { lineHeight: '1.5rem' }], // 16px (was 14px)
        base: ['1.125rem', { lineHeight: '1.75rem' }], // 18px (was 16px)
        lg: ['1.25rem', { lineHeight: '1.75rem' }], // 20px (was 18px)
      },
      borderRadius: {
        sm: '4px',
        md: '8px',
      },
    },
  },
  plugins: [],
} satisfies Config;
