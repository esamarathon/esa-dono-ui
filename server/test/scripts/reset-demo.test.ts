import { expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('../../../scripts/reset-demo.sh', import.meta.url));

// Prefixes for the `case "$*"` patterns that match the preserve step's
// docker compose exec calls (step 0) and the restore step's (step 4e). Shell
// case patterns: each literal must be quoted and the `*` left unquoted
// (`'prefix'*'fragment')`), or the `)` closing the pattern lands inside a
// quote and the script dies on a syntax error.
const EXPORT_STATE = 'compose exec -T -w /app/server dono-backend sh -c ';
const EXPORT_FILES = 'compose exec -T dono-backend sh -c ';

it.each([
  { key: '', authExit: '0', expectedCalls: [], message: 'ADMIN_API_KEY' },
  {
    key: 'wrong-key',
    authExit: '1',
    expectedCalls: ['ps', 'auth'],
    message: 'authentication check failed',
  },
  {
    key: 'test-admin-key',
    authExit: '0',
    expectedCalls: ['ps', 'auth', 'export-state', 'export-files', 'down'],
    message: '',
  },
])(
  'checks credentials before destroying data (key: "$key", auth result: $authExit)',
  async ({ key, authExit, expectedCalls, message }) => {
    const dir = await mkdtemp(join(tmpdir(), 'reset-demo-'));
    const log = join(dir, 'docker-calls');
    try {
      await writeFile(log, '');
      await writeFile(
        join(dir, 'docker'),
        `#!/bin/sh
case "$*" in
  'compose ps -q dono-backend')
    echo ps >> "$CALL_LOG"
    echo backend-container
    ;;
  'compose exec -T -e ADMIN_API_KEY dono-backend node --input-type=module -e '*)
    echo auth >> "$CALL_LOG"
    exit "$AUTH_CHECK_EXIT"
    ;;
  '${EXPORT_STATE}'*'preserve-demo-state.ts export')
    echo export-state >> "$CALL_LOG"
    echo '{"version":1}'
    ;;
  '${EXPORT_FILES}'*'test ! -d '*)
    echo export-files >> "$CALL_LOG"
    ;;
  'compose down -v')
    echo down >> "$CALL_LOG"
    exit 99
    ;;
  *) exit 98 ;;
esac
`,
        { mode: 0o755 },
      );
      await expect(
        exec('bash', [script], {
          env: {
            ...process.env,
            PATH: `${dir}${delimiter}${process.env.PATH}`,
            DEMO_RESET_ALLOWED: '1',
            DEMO_RESET_STATE_DIR: join(dir, 'state'),
            ADMIN_API_KEY: key,
            CALL_LOG: log,
            AUTH_CHECK_EXIT: authExit,
          },
        }),
      ).rejects.toMatchObject({
        code: expectedCalls.includes('down') ? 99 : 1,
        stderr: expect.stringContaining(message),
      });
      expect((await readFile(log, 'utf8')).trim().split('\n').filter(Boolean)).toEqual(
        expectedCalls,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

// A snapshot that cannot be taken must stop the run: 'down -v' would destroy
// the very state the snapshot exists to carry across the wipe.
it('refuses to reset when the state export fails, before anything is deleted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reset-demo-'));
  const log = join(dir, 'docker-calls');
  try {
    await writeFile(log, '');
    await writeFile(
      join(dir, 'docker'),
      `#!/bin/sh
case "$*" in
  'compose ps -q dono-backend')
    echo ps >> "$CALL_LOG"
    echo backend-container
    ;;
  'compose exec -T -e ADMIN_API_KEY dono-backend node --input-type=module -e '*)
    echo auth >> "$CALL_LOG"
    ;;
  '${EXPORT_STATE}'*'preserve-demo-state.ts export')
    echo export-state >> "$CALL_LOG"
    exit 1
    ;;
  'compose down -v'|'compose up -d')
    echo down >> "$CALL_LOG"
    exit 99
    ;;
  *) exit 98 ;;
esac
`,
      { mode: 0o755 },
    );
    await expect(
      exec('bash', [script], {
        env: {
          ...process.env,
          PATH: `${dir}${delimiter}${process.env.PATH}`,
          DEMO_RESET_ALLOWED: '1',
          DEMO_RESET_STATE_DIR: join(dir, 'state'),
          ADMIN_API_KEY: 'test-admin-key',
          CALL_LOG: log,
        },
      }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('no data was deleted'),
    });
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
      'ps',
      'auth',
      'export-state',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('seeds through the first non-internal backend network that reaches it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reset-demo-'));
  const log = join(dir, 'docker-calls');
  try {
    await writeFile(log, '');
    // Like Docker: `{{$k}}` concatenates network names; `{{println $k}}` puts one per line.
    // The seed helper installs packages, so an internal network (no internet) must be skipped.
    await writeFile(
      join(dir, 'docker'),
      `#!/bin/sh
case "$*" in
  'compose ps -q dono-backend') echo backend-container ;;
  'compose exec -T -e ADMIN_API_KEY dono-backend node --input-type=module -e '*) exit 0 ;;
  '${EXPORT_STATE}'*'preserve-demo-state.ts export') echo '{"version":1}' ;;
  '${EXPORT_FILES}'*'test ! -d '*) exit 0 ;;
  'compose down -v'|'compose up -d') exit 0 ;;
  'inspect backend-container --format '*println*) printf 'a-internal\\nb-unreachable\\nc-app\\n' ;;
  'inspect backend-container --format '*) printf 'a-internalb-unreachablec-app\\n' ;;
  'network inspect --format {{.Internal}} a-internal') echo true ;;
  'network inspect --format {{.Internal}} '*) echo false ;;
  'run --rm --network '*' curlimages/curl:'*)
    echo "health $4" >> "$CALL_LOG"
    [ "$4" = c-app ]
    ;;
  'run --rm --network '*' -v '*)
    echo "seed $4" >> "$CALL_LOG"
    exit 97
    ;;
  *) exit 98 ;;
esac
`,
      { mode: 0o755 },
    );
    // The host port is unreachable, and waiting is instant.
    await writeFile(join(dir, 'curl'), '#!/bin/sh\nexit 7\n', { mode: 0o755 });
    await writeFile(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    await expect(
      exec('bash', [script], {
        env: {
          ...process.env,
          PATH: `${dir}${delimiter}${process.env.PATH}`,
          DEMO_RESET_ALLOWED: '1',
          DEMO_RESET_STATE_DIR: join(dir, 'state'),
          ADMIN_API_KEY: 'test-admin-key',
          CALL_LOG: log,
        },
      }),
    ).rejects.toMatchObject({ code: 97 });
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
      'health b-unreachable',
      'health c-app',
      'seed c-app',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// #92: the nightly demo reset must still produce the API-key banner, so its
// prisma seed run carries the opt-in (SEED_KEY_BANNER=true) and runs outside
// production (the container's NODE_ENV is production).
it('runs the key-banner seed with the SEED_KEY_BANNER opt-in outside production', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reset-demo-'));
  const log = join(dir, 'docker-calls');
  try {
    await writeFile(log, '');
    await writeFile(
      join(dir, 'docker'),
      `#!/bin/sh
case "$*" in
  'compose ps -q dono-backend') echo backend-container ;;
  'compose exec -T -e ADMIN_API_KEY dono-backend node --input-type=module -e '*) exit 0 ;;
  '${EXPORT_STATE}'*'preserve-demo-state.ts export') echo '{"version":1}' ;;
  '${EXPORT_FILES}'*'test ! -d '*) exit 0 ;;
  'compose down -v'|'compose up -d') exit 0 ;;
  'inspect backend-container --format '*println*) printf 'demo-net\\n' ;;
  'network inspect --format {{.Internal}} demo-net') echo false ;;
  'run --rm --network '*' curlimages/curl:'*)
    echo "health $4" >> "$CALL_LOG"
    exit 0
    ;;
  'run --rm --network '*' -v '*)
    echo "seed-helper $4" >> "$CALL_LOG"
    exit 0
    ;;
  'compose exec -T -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server dono-backend sh -c '*)
    echo "seed-exec $*" >> "$CALL_LOG"
    exit 99
    ;;
  *) exit 98 ;;
esac
`,
      { mode: 0o755 },
    );
    // The host port is unreachable, and waiting is instant.
    await writeFile(join(dir, 'curl'), '#!/bin/sh\nexit 7\n', { mode: 0o755 });
    await writeFile(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    await expect(
      exec('bash', [script], {
        env: {
          ...process.env,
          PATH: `${dir}${delimiter}${process.env.PATH}`,
          DEMO_RESET_ALLOWED: '1',
          DEMO_RESET_STATE_DIR: join(dir, 'state'),
          ADMIN_API_KEY: 'test-admin-key',
          CALL_LOG: log,
        },
      }),
    ).rejects.toMatchObject({ code: 99 });
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
      'health demo-net',
      'seed-helper demo-net',
      'seed-exec compose exec -T -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server dono-backend sh -c /app/node_modules/.bin/tsx prisma/seed.ts',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// The full preserve/restore round trip: the snapshot JSON and the feedback
// report tarball leave the container before 'down -v' and are piped back into
// the fresh container after the seeds (step 4e), byte for byte.
it('preserves operator state before teardown and pipes it back after seeding', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reset-demo-'));
  const log = join(dir, 'docker-calls');
  const importCapture = join(dir, 'imported-state.json');
  const filesCapture = join(dir, 'imported-files.tgz');
  const snapshot = '{"version":1,"feature_flags":[],"donors":[],"feedback":[]}';
  try {
    await writeFile(log, '');
    await writeFile(
      join(dir, 'docker'),
      `#!/bin/sh
case "$*" in
  'compose ps -q dono-backend') echo backend-container ;;
  'compose exec -T -e ADMIN_API_KEY dono-backend node --input-type=module -e '*'feature-flags'*)
    echo feedback-flag >> "$CALL_LOG"
    ;;
  'compose exec -T -e ADMIN_API_KEY dono-backend node --input-type=module -e '*) exit 0 ;;
  '${EXPORT_STATE}'*'preserve-demo-state.ts export')
    echo export-state >> "$CALL_LOG"
    printf '%s' "$SNAPSHOT"
    ;;
  '${EXPORT_FILES}'*'test ! -d '*)
    echo export-files >> "$CALL_LOG"
    printf 'TGZBYTES'
    ;;
  'compose down -v')
    echo down >> "$CALL_LOG"
    ;;
  'compose up -d')
    echo up >> "$CALL_LOG"
    ;;
  'inspect backend-container --format '*println*) printf 'demo-net\\n' ;;
  'network inspect --format {{.Internal}} demo-net') echo false ;;
  'run --rm --network '*' curlimages/curl:'*)
    echo "health $4" >> "$CALL_LOG"
    exit 0
    ;;
  'run --rm --network '*' -v '*)
    echo "seed-helper $4" >> "$CALL_LOG"
    exit 0
    ;;
  'compose exec -T -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server dono-backend sh -c '*)
    echo seed-exec >> "$CALL_LOG"
    ;;
  '${EXPORT_STATE}'*'preserve-demo-state.ts import')
    echo restore-state >> "$CALL_LOG"
    cat > "$IMPORT_CAPTURE"
    ;;
  '${EXPORT_FILES}'*'tar xzf '*)
    echo restore-files >> "$CALL_LOG"
    cat > "$FILES_CAPTURE"
    ;;
  *) exit 98 ;;
esac
`,
      { mode: 0o755 },
    );
    // The host port is unreachable, and waiting is instant. The feedback flag
    // enable (4c) goes through curl and degrades to a WARN when curl fails.
    await writeFile(join(dir, 'curl'), '#!/bin/sh\nexit 7\n', { mode: 0o755 });
    await writeFile(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { stdout } = await exec('bash', [script], {
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        DEMO_RESET_ALLOWED: '1',
        DEMO_RESET_STATE_DIR: join(dir, 'state'),
        ADMIN_API_KEY: 'test-admin-key',
        DONO_FEEDBACK_AGENT_TOKEN: '',
        CALL_LOG: log,
        SNAPSHOT: snapshot,
        IMPORT_CAPTURE: importCapture,
        FILES_CAPTURE: filesCapture,
      },
    });
    expect(stdout).toContain('Demo reset COMPLETE');
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
      'export-state',
      'export-files',
      'down',
      'up',
      'health demo-net',
      'seed-helper demo-net',
      'seed-exec',
      'feedback-flag',
      'restore-state',
      'restore-files',
    ]);
    expect(await readFile(importCapture, 'utf8')).toBe(snapshot);
    expect(await readFile(filesCapture, 'utf8')).toBe('TGZBYTES');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
