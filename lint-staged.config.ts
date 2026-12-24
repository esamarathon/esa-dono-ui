import type { Configuration } from 'lint-staged';

// lint-staged runs returned command strings through a shell. Quote every
// filename: a path containing a space (e.g. a worktree directory such as
// "tests review") otherwise splits into two arguments and prettier/eslint
// reject the fragments.
const quote = (f: string): string => `'${f.replace(/'/g, `'\\''`)}'`;

const config: Configuration = {
  '*.{js,jsx,ts,tsx}': (filenames) => {
    const clientFiles = filenames.filter((f) => f.startsWith('client/'));
    const serverFiles = filenames.filter((f) => f.startsWith('server/'));
    const tasks: string[] = [];
    if (clientFiles.length)
      tasks.push(
        `eslint --fix --config client/eslint.config.ts ${clientFiles.map(quote).join(' ')}`,
      );
    if (serverFiles.length)
      tasks.push(
        `eslint --fix --config server/eslint.config.ts ${serverFiles.map(quote).join(' ')}`,
      );
    tasks.push(`prettier --write ${filenames.map(quote).join(' ')}`);
    return tasks;
  },
  '*.{json,css,md,yml,yaml}': (filenames) => `prettier --write ${filenames.map(quote).join(' ')}`,
};

export default config;
