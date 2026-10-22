import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AppLogger, LogFields } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import { IMPORT_REASON } from '../../application/import-historical-ticket.js';
import { ZendeskAttachmentSource } from './zendesk/zendesk-attachment.source.js';
import { parseZendeskMapping } from './zendesk/zendesk-mapping.js';
import type { ZendeskMapping } from './zendesk/zendesk-mapping.js';
import { ZendeskTicketSource } from './zendesk/zendesk-ticket.source.js';
import { ZendeskClient, zendeskConnectionSchema } from './zendesk/zendesk.client.js';
import type { ExportPosition, ZendeskConnection } from './zendesk/zendesk.client.js';
import type { ZendeskImportServices } from './zendesk-import.module.js';
import { ZendeskImportRun } from './zendesk-import.run.js';

/** EX_USAGE: the entrypoint's own code for a role or an argument it does not know. */
const USAGE_ERROR = 64;
/** The configuration, the mapping, the organization, Zendesk or a ticket failed: the report says which. */
const FAILED = 1;
/** The lowest request rate of a Zendesk plan (Team): a safe default when the operator does not say. */
const DEFAULT_REQUESTS_PER_MINUTE = 200;

export const ZENDESK_IMPORT_USAGE = [
  'usage: import zendesk --organization <id|slug> --mapping <file> (--start <ISO date> | --state <file>) [--state <file>] [--include-closed] [--dry-run] [--report <file>]',
  '  --organization  the organization the tickets go to: its id, or its slug ("default" in a single-organization installation)',
  '  --mapping       JSON file: Zendesk brands -> product and support mailbox; optionally groups -> team (else the product\'s help desk), customStatuses, priorities',
  '  --start         first pass: read the tickets Zendesk changed since this date (ISO 8601, e.g. 2025-01-01 or 2025-01-01T00:00:00Z)',
  '  --state         JSON file with the export cursor: a run resumes from it when it exists and saves the new one when every ticket before it was handled',
  '  --include-closed  solved and closed tickets too (only open ones by default)',
  '  --dry-run       check every ticket and report what would happen; writes nothing (not even the state file)',
  '  --report        JSON file for the operator: counts, Zendesk id -> Tasuke number or outcome, files not imported',
  'environment: ZENDESK_SUBDOMAIN, ZENDESK_EMAIL, ZENDESK_API_TOKEN, ZENDESK_REQUESTS_PER_MINUTE (default 200), plus the API\'s own (MONGODB_URI, ...)',
].join('\n');

/** The variables the command reads besides the API's own. The token is a secret: never printed, logged or written to the report. */
const zendeskEnvSchema = z.object({
  ZENDESK_SUBDOMAIN: zendeskConnectionSchema.shape.subdomain,
  ZENDESK_EMAIL: zendeskConnectionSchema.shape.email,
  ZENDESK_API_TOKEN: zendeskConnectionSchema.shape.apiToken,
  ZENDESK_REQUESTS_PER_MINUTE: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.number().int().positive())
    .optional(),
});

/** The state file: the cursor of the export to resume from, and when it was saved. */
const stateFileSchema = z.object({ cursor: z.string().min(1), savedAt: z.string().optional() });

/** A date, or a date and time with its offset: what `--start` takes. */
const START_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

interface CommandArgs {
  readonly organization: string;
  readonly mapping: string;
  readonly start?: Date;
  readonly state?: string;
  readonly report?: string;
  readonly includeClosed: boolean;
  readonly dryRun: boolean;
}

/** What the command reaches outside itself, so a test can play every part. */
export interface ZendeskImportCommandIo {
  readonly env: NodeJS.ProcessEnv;
  readonly out: { write(text: string): unknown };
  /** The operator's files: the mapping and the state read, the report and the state written (whole, never half). */
  readonly files: { read(path: string): Promise<string>; write(path: string, content: string): Promise<void> };
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly correlationId?: () => string;
  /** Boots the application (its database, the use case): only after every argument, variable and file was checked. */
  open(): Promise<{ readonly services: ZendeskImportServices; close(): Promise<void> }>;
}

/** A failure as its class and code only: a driver message can echo a connection string or a value. */
function classified(error: unknown): string {
  const { name, code } = classifyError(error);
  return `${name}${code === undefined ? '' : ` ${code}`}`;
}

/** Writes each log event as one `event key=value` line: ids, counts and codes only (the `AppLogger` contract). */
function lineLogger(out: { write(text: string): unknown }): AppLogger {
  const line = (event: string, fields: LogFields = {}): void => void out.write(`${[event, ...Object.entries(fields).map(([key, value]) => `${key}=${String(value)}`)].join(' ')}\n`);
  return { info: line, warn: line, error: line };
}

function parseArgs(args: readonly string[]): CommandArgs | 'help' | undefined {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (arg === '--help' || arg === '-h') return 'help';
    if (arg === '--include-closed' || arg === '--dry-run') {
      flags.add(arg);
      continue;
    }
    if (!['--organization', '--mapping', '--start', '--state', '--report'].includes(arg) || values.has(arg)) return undefined;
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--') || value.trim() === '') return undefined;
    values.set(arg, value);
    index += 1;
  }
  const organization = values.get('--organization');
  const mapping = values.get('--mapping');
  const startText = values.get('--start');
  const state = values.get('--state');
  if (organization === undefined || mapping === undefined || (startText === undefined && state === undefined)) return undefined;
  let start: Date | undefined;
  if (startText !== undefined) {
    if (!START_DATE.test(startText) || Number.isNaN(Date.parse(startText))) return undefined;
    start = new Date(startText);
  }
  const report = values.get('--report');
  return { organization, mapping, ...(start === undefined ? {} : { start }), ...(state === undefined ? {} : { state }), ...(report === undefined ? {} : { report }), includeClosed: flags.has('--include-closed'), dryRun: flags.has('--dry-run') };
}

function connectionOf(env: NodeJS.ProcessEnv): ZendeskConnection | string[] {
  const parsed = zendeskEnvSchema.safeParse(env);
  if (!parsed.success) return [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))].sort();
  return {
    subdomain: parsed.data.ZENDESK_SUBDOMAIN,
    email: parsed.data.ZENDESK_EMAIL,
    apiToken: parsed.data.ZENDESK_API_TOKEN,
    requestsPerMinute: parsed.data.ZENDESK_REQUESTS_PER_MINUTE ?? DEFAULT_REQUESTS_PER_MINUTE,
  };
}

/** The file's text, or `undefined` when it does not exist; any other fault is thrown (classified by the caller). */
async function readIfPresent(io: ZendeskImportCommandIo, path: string): Promise<string | undefined> {
  try {
    return await io.files.read(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Reads and checks the mapping file; a refusal names the fields by JSON Pointer and code, never their values. */
async function mappingOf(io: ZendeskImportCommandIo, path: string): Promise<ZendeskMapping | string> {
  let text: string | undefined;
  try {
    text = await readIfPresent(io, path);
  } catch (error) {
    return `cannot read the mapping file (${classified(error)})`;
  }
  if (text === undefined) return 'the mapping file does not exist';
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return 'the mapping file is not valid JSON';
  }
  const mapping = parseZendeskMapping(json);
  return mapping.isOk() ? mapping.unwrap() : mapping.unwrapErr().message;
}

/** Where the export starts: the saved cursor when the state file has one, else the start date; a message when neither can be used. */
async function startOf(io: ZendeskImportCommandIo, args: CommandArgs): Promise<ExportPosition | string> {
  if (args.state !== undefined) {
    let text: string | undefined;
    try {
      text = await readIfPresent(io, args.state);
    } catch (error) {
      return `cannot read the state file (${classified(error)})`;
    }
    if (text !== undefined) {
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return 'the state file is not valid JSON';
      }
      const state = stateFileSchema.safeParse(json);
      return state.success ? { cursor: state.data.cursor } : 'the state file holds no cursor';
    }
  }
  return args.start === undefined ? 'the state file does not exist yet: the first run needs --start' : { startTime: args.start };
}

/**
 * `node dist/main.js import zendesk ...` (ADR-0078 §1, §10): with the API's own environment and the `ZENDESK_*` variables, imports the tickets of a Zendesk
 * account into one organization, as the `SYSTEM` actor with reason `import`. It checks the arguments, the variables and the mapping before it opens anything,
 * reads the export from `--start` or the cursor in `--state`, imports oldest first, writes the operator's report and saves the new cursor only when every
 * ticket before it was handled (never in a dry run). Answers 0 when the export was read to its end and every ticket was handled (rejected and skipped ones
 * included: the report lists them), 1 otherwise, 64 for a usage error. Prints ids, codes and counts only (golden rule 7).
 */
export async function runZendeskImportCommand(args: readonly string[], io: ZendeskImportCommandIo = defaultIo()): Promise<number> {
  const [system, ...rest] = args;
  const parsed = system === 'zendesk' ? parseArgs(rest) : undefined;
  if (parsed === 'help') {
    io.out.write(`${ZENDESK_IMPORT_USAGE}\n`);
    return 0;
  }
  if (parsed === undefined) {
    io.out.write(`import: ${ZENDESK_IMPORT_USAGE}\n`);
    return USAGE_ERROR;
  }
  const fail = (message: string): number => {
    io.out.write(`import zendesk: ${message}\n`);
    return FAILED;
  };
  const connection = connectionOf(io.env);
  if (Array.isArray(connection)) return fail(`invalid or missing environment variables: ${connection.join(', ')}`);
  const mapping = await mappingOf(io, parsed.mapping);
  if (typeof mapping === 'string') return fail(mapping);
  const start = await startOf(io, parsed);
  if (typeof start === 'string') return fail(start);

  let opened: Awaited<ReturnType<ZendeskImportCommandIo['open']>>;
  try {
    opened = await io.open();
  } catch (error) {
    io.out.write(`zendesk_import_failed error=Cannot start the application (${classified(error)})\n`);
    return FAILED;
  }
  try {
    const { services } = opened;
    const tenantId = await services.organizationOf(parsed.organization);
    if (tenantId === undefined) return fail('there is no organization with that id or slug');
    const log = lineLogger(io.out);
    const startedAt = services.clock.now();
    log.info('zendesk_import_started', { organization: tenantId, dryRun: parsed.dryRun, includeClosed: parsed.includeClosed, from: 'cursor' in start ? 'cursor' : 'date' });

    const client = new ZendeskClient(connection, { clock: services.clock, ...(io.sleep === undefined ? {} : { sleep: io.sleep }), ...(io.fetchImpl === undefined ? {} : { fetchImpl: io.fetchImpl }) });
    const attachments = new ZendeskAttachmentSource(client);
    const run = new ZendeskImportRun({ source: new ZendeskTicketSource({ client, mapping, attachments }), importer: services.importerFor(attachments), logger: log });
    const actor = { type: 'SYSTEM', tenantId, reason: IMPORT_REASON } as const;
    const report = await services.inOrganization(tenantId, () => run.run({ start, includeClosed: parsed.includeClosed, dryRun: parsed.dryRun, actor, correlationId: io.correlationId?.() ?? randomUUID() }));

    const finishedAt = services.clock.now();
    const saveCursor = !parsed.dryRun && parsed.state !== undefined && report.cursor !== undefined && !('cursor' in start && start.cursor === report.cursor);
    if (saveCursor) await io.files.write(parsed.state, `${JSON.stringify({ cursor: report.cursor, savedAt: finishedAt.toISOString() }, null, 2)}\n`);
    if (parsed.report !== undefined) {
      const document = {
        system: 'zendesk',
        organization: tenantId,
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        start: 'cursor' in start ? { from: 'cursor' } : { from: 'date', startTime: start.startTime.toISOString() },
        includeClosed: parsed.includeClosed,
        ...report,
        cursorSaved: saveCursor,
      };
      await io.files.write(parsed.report, `${JSON.stringify(document, null, 2)}\n`);
    }
    return report.complete ? 0 : FAILED;
  } catch (error) {
    io.out.write(`zendesk_import_failed error=${classified(error)}\n`);
    return FAILED;
  } finally {
    await opened.close();
  }
}

/** The real process: its environment and stdout, the files on disk (written to a temporary name, then renamed) and the application context. */
function defaultIo(): ZendeskImportCommandIo {
  return {
    env: process.env,
    out: process.stdout,
    files: {
      read: (path) => readFile(path, 'utf8'),
      write: async (path, content) => {
        const temporary = `${path}.${process.pid}.tmp`;
        await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600 }); // the report names files of customers: readable by the operator only
        await rename(temporary, path);
      },
    },
    open: async () => {
      const { openZendeskImportContext } = await import('./zendesk-import.context.js'); // Nest and the modules load only once the arguments are right
      return openZendeskImportContext();
    },
  };
}
