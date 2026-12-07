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
      borderRadius: {
        sm: '4px',
        md: '8px',
      },
    },
  },
  plugins: [],
} satisfies Config;
