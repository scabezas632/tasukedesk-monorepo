import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const SEED = fileURLToPath(new URL('../../../api/test/support/triage-seed.mjs', import.meta.url));

/**
 * Puts a ticket in the triage queue of the stack's organization, as the mail intake of SP-4 will (ADR-0018). No route of the API creates one, so the API's own test seed writes it
 * into the database of this run (`E2E_STACK_MONGODB_URI`, set by the stack), and the API's tests pin what it writes to the real stores. Answers its id and its `TRI-` number.
 */
export async function seedTriageTicket(input: { subject?: string; body?: string; displayName?: string } = {}): Promise<{ id: string; number: string }> {
  const uri = process.env['E2E_STACK_MONGODB_URI'];
  if (uri === undefined) throw new Error('E2E_STACK_MONGODB_URI is not set: the browser test stack sets it in its global setup');
  const { stdout } = await run(process.execPath, [SEED, JSON.stringify(input)], { env: { ...process.env, MONGODB_URI: uri } });
  return JSON.parse(stdout.trim()) as { id: string; number: string };
}
