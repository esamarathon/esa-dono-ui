// CLI shell for the Crew Corner import. The logic lives in crew-corner-import.ts.
//
// No dotenv: DATABASE_URL comes from the environment (the server's database,
// like prisma/seed.ts) and the Crew Corner token from an explicit file.
// Dry-run is default; --apply opts in (the transition-cli.ts convention).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setDispatchEnabled } from '../services/webhooks/dispatcher.js';
import { fetchExport, formatReport, runImport, type ImportOptions } from './crew-corner-import.js';

const usage = `Usage: tsx server/scripts/crew-corner-import-cli.ts --event SLUG --token-file /absolute/token.txt [options]
  --base-url URL          Crew Corner base URL (default https://crewcorner.esamarathon.com)
  --slug SLUG             dono Event slug (default: the Crew Corner event slug)
  --stream ID             Crew Corner stream id for the Channel's schedule_stream_id (default: first stream)
  --channel-name NAME     dono Channel name (default: the stream's name)
  --theme winter|summer   dono Event theme, only used at Event creation
  --statuses LIST         proposal statuses to import, comma-separated
                          (default: approved,shortlisted)
  --apply                 write the plan (default: dry run, print only)
  --help
Imports the Crew Corner Event and its incentive proposals into dono.
The token is a Crew Corner bearer token with the 'incentives' scope (submissions page).
Requires DATABASE_URL in the environment — the target database. Dry-run is default.
Imported incentives always start inactive; is_active, ends_at and Event activation stay manual.`;

const KNOWN_STATUSES = ['proposed', 'shortlisted', 'approved', 'rejected'];

function absolute(value: string | undefined): string {
  if (!value || !path.isAbsolute(value)) throw Error('An absolute path is required');
  return value;
}

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      event: { type: 'string' },
      'base-url': { type: 'string' },
      'token-file': { type: 'string' },
      slug: { type: 'string' },
      stream: { type: 'string' },
      'channel-name': { type: 'string' },
      theme: { type: 'string' },
      statuses: { type: 'string' },
      apply: { type: 'boolean' },
    },
  });
  if (v.help) {
    console.log(usage);
    return;
  }
  if (positionals.length) throw Error(usage);
  if (!v.event) throw Error('--event (the Crew Corner event slug) is required');
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL must point at the target database');
  const token = readFileSync(absolute(v['token-file']), 'utf8').trim();
  if (!token) throw Error('The token file is empty');

  const opts: ImportOptions = {};
  if (v.slug) opts.slug = v.slug;
  if (v['channel-name']) opts.channelName = v['channel-name'];
  if (v.stream) {
    const streamId = Number.parseInt(v.stream, 10);
    if (!Number.isInteger(streamId)) throw Error('--stream must be an integer id');
    opts.streamId = streamId;
  }
  if (v.theme) {
    if (v.theme !== 'winter' && v.theme !== 'summer')
      throw Error('--theme must be winter or summer');
    opts.theme = v.theme;
  }
  if (v.statuses) {
    const statuses = v.statuses
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const unknown = statuses.filter((s) => !KNOWN_STATUSES.includes(s));
    if (!statuses.length || unknown.length)
      throw Error(`--statuses must be a comma-separated subset of ${KNOWN_STATUSES.join(', ')}`);
    opts.statuses = statuses;
  }

  const input = await fetchExport(
    v['base-url'] ?? 'https://crewcorner.esamarathon.com',
    token,
    v.event,
  );
  // Only queue webhook messages. The running server delivers them on its next
  // safety tick; a second dispatcher here would send them twice.
  setDispatchEnabled(false);
  const report = await runImport(input, opts, { apply: Boolean(v.apply) });
  console.log(formatReport(report));
  // Flush stdout and exit without waiting for idle connections to close.
  process.stdout.write('', () => process.exit(0));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
