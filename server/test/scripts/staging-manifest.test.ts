import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const manifestUrl = new URL('../../../scripts/staging-files.sha256', import.meta.url);
const dockerfileUrl = new URL('../../../Dockerfile.backend', import.meta.url);
const driftCheckUrl = new URL('../../../scripts/check-staging-drift.sh', import.meta.url);

// The ops-file set that runs on the staging host (oci-public): the demo reset
// chain, the simulator chain, the seed helper and the systemd units. Kept in
// two-way parity with scripts/staging-files.sha256, like routes against
// openapi.yaml: a file added to (or dropped from) the host set must change the
// manifest too, or this fails. Files NOT on the host (smoke-test.sh, dev-only
// tools) must not be listed.
const OPS_FILES = [
  'docker-compose.yml',
  'seed-dev.sh',
  'scripts/check-staging-drift.sh',
  'scripts/deploy-staging.sh',
  'scripts/reset-demo.sh',
  'scripts/run-seed-staging.sh',
  'scripts/run-simulator.sh',
  'scripts/systemd/demo-reset.service',
  'scripts/systemd/demo-reset.timer',
  'scripts/systemd/install-systemd-timers.sh',
  'scripts/systemd/simulator-run.service',
  'scripts/systemd/simulator-run.timer',
];

type ManifestEntry = { hash: string; path: string };

async function readManifest(): Promise<ManifestEntry[]> {
  const text = await readFile(manifestUrl, 'utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const [, hash, path] = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line) ?? [];
      if (hash === undefined || path === undefined) {
        throw new Error(`manifest line is not in sha256sum format: ${JSON.stringify(line)}`);
      }
      return { hash, path };
    });
}

it('manifest lists exactly the staging ops files', async () => {
  const entries = await readManifest();
  expect(entries.map((entry) => entry.path).sort()).toEqual([...OPS_FILES].sort());
});

it('every manifest entry matches the file content', async () => {
  for (const entry of await readManifest()) {
    const content = await readFile(new URL(`../../../${entry.path}`, import.meta.url));
    const hash = createHash('sha256').update(content).digest('hex');
    expect(hash, `${entry.path} differs from the manifest; regenerate it with:`).toBe(entry.hash);
  }
});

it('the manifest rides in the backend image where the host drift check reads it', async () => {
  const [dockerfile, driftCheck] = await Promise.all([
    readFile(dockerfileUrl, 'utf8'),
    readFile(driftCheckUrl, 'utf8'),
  ]);
  expect(dockerfile).toContain('COPY --chown=dono:dono scripts/staging-files.sha256 ./scripts/');
  // Keep in sync with the COPY target above: the check reads the manifest from
  // the running container, at exactly the path the image puts it.
  expect(driftCheck).toContain('MANIFEST_IN_IMAGE=/app/scripts/staging-files.sha256');
});
