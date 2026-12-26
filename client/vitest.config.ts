import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    css: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Static staff/manual pages are documentation, not behavior — skip them
      // for coverage so they don't drag the global thresholds down.
      exclude: [
        'src/main.tsx',
        'src/lib/tracing.ts',
        'src/config.ts',
        'src/pages/shared/**',
        'src/pages/admin/AdminHelp.tsx',
        'src/pages/moderator/ModeratorHelp.tsx',
        // Prototype branch only (#576): throwaway code without tests. Never merge this line.
        'src/pages/prototype-desktop-donate/**',
      ],
      // `include` makes untested files appear at 0% (rather than dropping out
      // of the metric), so a new page shipped without tests drags coverage
      // down and trips the thresholds below.
      // Thresholds updated to match current coverage levels (~80% statements).
      // Raise these as coverage improves. Enable `perFile: true` once every file
      // has baseline coverage so a new 0%-covered page fails CI immediately.
      thresholds: {
        statements: 78,
        branches: 65,
        functions: 68,
        lines: 80,
      },
    },
  },
});
