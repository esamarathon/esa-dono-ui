// CLI over services/demoState.ts for scripts/reset-demo.sh: carry the
// operator state (feature-flag toggles, non-demo donor accounts, feedback
// rows, Service tokens) across the nightly demo reset's volume drop.
//
// Run in the backend container (like prisma/seed.ts — the runtime image ships
// tsx but no npm):
//
//   tsx scripts/preserve-demo-state.ts export          # snapshot JSON -> stdout
//   tsx scripts/preserve-demo-state.ts import          # snapshot JSON <- stdin
//   tsx scripts/preserve-demo-state.ts pin-agent-donor # feedback-agent donor <- $DONO_FEEDBACK_AGENT_TOKEN
//
// 'export' writes ONLY the JSON to stdout (diagnostics go to stderr) so the
// caller can redirect stdout straight into the snapshot file. 'import' is the
// transactional restore; re-running it is safe.

import 'dotenv/config';
import prisma from '../lib/prisma.js';
import { exportDemoState, importDemoState, pinAgentDonor } from '../services/demoState.js';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

let code = 0;
try {
  const mode = process.argv[2];
  if (mode === 'export') {
    process.stdout.write(`${JSON.stringify(await exportDemoState(), null, 2)}\n`);
  } else if (mode === 'import') {
    const raw = await readStdin();
    const summary = await importDemoState(JSON.parse(raw));
    console.log(
      `restored ${summary.flags} feature flags, ${summary.donors_restored} donors (${summary.donors_skipped} already present), ${summary.feedback_restored} feedback reports, ${summary.service_tokens_restored} Service tokens (${summary.service_tokens_skipped} already present)`,
    );
  } else if (mode === 'pin-agent-donor') {
    await pinAgentDonor(process.env.DONO_FEEDBACK_AGENT_TOKEN);
    console.log('feedback agent donor pinned to DONO_FEEDBACK_AGENT_TOKEN');
  } else {
    console.error('usage: preserve-demo-state.ts export|import|pin-agent-donor');
    code = 2;
  }
} catch (err) {
  console.error(`preserve-demo-state: ${err instanceof Error ? err.message : String(err)}`);
  code = 1;
} finally {
  await prisma.$disconnect();
}
process.exit(code);
