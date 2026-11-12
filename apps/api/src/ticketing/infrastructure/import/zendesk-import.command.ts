import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AppLogger, LogFields } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { IMPORT_REASON } from '../../application/import-historical-ticket.js';
import type { QueueZendeskImportRunError } from '../../application/queue-zendesk-import-run.js';
import type { ZendeskImportRunSnapshot } from '../../domain/zendesk-import-run.js';
import { InvalidZendeskImportRunError, ZendeskImportRunAlreadyActiveError } from '../../domain/zendesk-import.errors.js';
import { parseZendeskMapping } from './zendesk/zendesk-mapping.js';
import type { ZendeskMapping } from './zendesk/zendesk-mapping.js';
import { zendeskConnectionSchema } from './zendesk/zendesk.client.js';
import type { ExportPosition, ZendeskConnection } from './zendesk/zendesk.client.js';
import type { ZendeskImportServices } from './zendesk-import.module.js';
import { buildZendeskImportReport, isCompleteRun } from './zendesk-import.report.js';
import type { ZendeskImportReport } from './zendesk-import.report.js';
import { resyncZendeskTickets } from './zendesk-resync.js';

/** EX_USAGE: the entrypoint's own code for a role or an argument it does not know. */
const USAGE_ERROR = 64;
/** The configuration, the mapping, the organization, Zendesk or a ticket failed: the report says which. */
const FAILED = 1;
/** The lowest request rate of a Zendesk plan (Team): a safe default when the operator does not say. */
const DEFAULT_REQUESTS_PER_MINUTE = 200;
/** How long an interrupted command waits for the batch in flight before it asks for the cancel anyway and exits (a second signal stops the wait). */
export const INTERRUPT_GRACE_MS = 30_000;

/** The signals that interrupt the command: it cancels its run instead of leaving it in progress. */
export type InterruptSignal = 'SIGINT' | 'SIGTERM';

export const ZENDESK_IMPORT_USAGE = [
  'usage: import zendesk --organization <id|slug> --mapping <file> (--start <ISO date> | --created-since <ISO date> | --state <file>) [--state <file>] [--include-closed] [--dry-run] [--report <file>]',
  '       import zendesk --resync --organization <id|slug> --mapping <file> [--files] [--dry-run] [--report <file>]',
  '  --organization  the organization the tickets go to: its id, or its slug ("default" in a single-organization installation)',
  '  --mapping       JSON file: Zendesk brands -> product and support mailbox; optionally groups -> team (else the product\'s help desk), customStatuses, priorities',
  '  --start         first pass: read the tickets Zendesk changed since this date (ISO 8601, e.g. 2025-01-01 or 2025-01-01T00:00:00Z)',
  '  --created-since first pass: import only the tickets created since this date (ISO 8601), reading the export from it; older ones are left out',
  '                  (created_before_start), open ones included. Not with --start. The state file keeps it: later runs inherit it, and refuse another one',
  '  --state         JSON file with the export cursor: a run resumes from it when it exists and saves the new one when the run completed with no ticket failed',
  '  --include-closed  solved and closed tickets too (only open ones by default)',
  '  --dry-run       check every ticket and report what would happen; writes no ticket (not even the state file): only the run and its report lines',
  '  --report        JSON file for the operator: counts, Zendesk id -> Tasuke number or outcome, files not imported',
  '  --resync        writes again the comments of the tickets imported before ADR-0105 (ADR-0106): their text as an import writes it now and',
  '                  their inline images, once per message; only tickets nobody answered in Tasuke that are not closed. No run is stored; with',
  '                  --dry-run it downloads and writes nothing. SIGINT or SIGTERM stops it between tickets (exits with 1); a new run continues',
  '  --files         with --resync only (ADR-0109): also downloads the files each imported message lacks, by their Zendesk id, at any importer',
  '                  version; asks Zendesk for every ticket it takes. A message with a file stored without its Zendesk id is listed, not taken',
  'Each import pass (not --resync) is a stored run of the import engine, driven here until it ends; an organization has one run in progress at a time.',
  'SIGINT or SIGTERM (Ctrl+C) lets the batch in flight finish (up to 30 s), cancels the run and exits with 1.',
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

/** The state file: the cursor of the export to resume from, when it was saved, and the created-since cutoff of the runs it continues (absent: none). */
const stateFileSchema = z.object({ cursor: z.string().min(1), savedAt: z.string().optional(), createdSince: z.string().optional() });

/** A date, or a date and time with its offset: what `--start` takes. */
const START_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

interface CommandArgs {
  readonly organization: string;
  readonly mapping: string;
  readonly start?: Date;
  readonly createdSince?: Date;
  readonly state?: string;
  readonly report?: string;
  readonly includeClosed: boolean;
  readonly dryRun: boolean;
  /** ADR-0106: re-sync the comments already imported instead of an import pass. */
  readonly resync: boolean;
  /** ADR-0109: with `resync`, the files the imported messages lost too. */
  readonly files: boolean;
}

/** A wait that can be called off: `done` settles when it ends, `cancel` stops it (and frees what holds the process). */
export interface GraceTimer {
  readonly done: Promise<void>;
  cancel(): void;
}

/** A real grace timer: unref'd, so it never keeps the process alive by itself, and cleared when cancelled. */
export function startGraceTimer(ms: number): GraceTimer {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const done = new Promise<void>((resolve) => {
    handle = setTimeout(resolve, ms);
    handle.unref();
  });
  return { done, cancel: () => clearTimeout(handle) };
}

/** What the command reaches outside itself, so a test can play every part. */
export interface ZendeskImportCommandIo {
  readonly env: NodeJS.ProcessEnv;
  readonly out: { write(text: string): unknown };
  /** The operator's files: the mapping and the state read, the report and the state written (whole, never half). */
  readonly files: { read(path: string): Promise<string>; write(path: string, content: string): Promise<void> };
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The grace an interrupted command gives the batch in flight; cancelled once that batch finishes. Left out: a real timer (or `sleep` when a test gave one). */
  readonly graceTimer?: (ms: number) => GraceTimer;
  readonly correlationId?: () => string;
  /** The process's SIGINT and SIGTERM: `on` listens until the function it answers is called. */
  readonly signals?: { on(listener: (signal: InterruptSignal) => void): () => void };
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
    if (arg === '--include-closed' || arg === '--dry-run' || arg === '--resync' || arg === '--files') {
      flags.add(arg);
      continue;
    }
    if (!['--organization', '--mapping', '--start', '--created-since', '--state', '--report'].includes(arg) || values.has(arg)) return undefined;
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--') || value.trim() === '') return undefined;
    values.set(arg, value);
    index += 1;
  }
  const organization = values.get('--organization');
  const mapping = values.get('--mapping');
  const startText = values.get('--start');
  const createdSinceText = values.get('--created-since');
  const state = values.get('--state');
  if (organization === undefined || mapping === undefined) return undefined;
  const report = values.get('--report');
  if (flags.has('--resync')) {
    // ADR-0106 §1: it takes the tickets imported before, never the export: a start, a cutoff, a state file or the closed tickets mean nothing to it.
    if (startText !== undefined || createdSinceText !== undefined || state !== undefined || flags.has('--include-closed')) return undefined;
    return { organization, mapping, ...(report === undefined ? {} : { report }), includeClosed: false, dryRun: flags.has('--dry-run'), resync: true, files: flags.has('--files') };
  }
  if (flags.has('--files')) return undefined; // ADR-0109: a mode of the re-sync, meaningless to an import pass
  if (startText === undefined && createdSinceText === undefined && state === undefined) return undefined;
  // The cutoff is the start of a first pass: both at once would say two different places to begin.
  if (startText !== undefined && createdSinceText !== undefined) return undefined;
  const start = startText === undefined ? undefined : dateOf(startText);
  const createdSince = createdSinceText === undefined ? undefined : dateOf(createdSinceText);
  if (start === null || createdSince === null) return undefined;
  return {
    organization,
    mapping,
    ...(start === undefined ? {} : { start }),
    ...(createdSince === undefined ? {} : { createdSince }),
    ...(state === undefined ? {} : { state }),
    ...(report === undefined ? {} : { report }),
    includeClosed: flags.has('--include-closed'),
    dryRun: flags.has('--dry-run'),
    resync: false,
    files: false,
  };
}

/** A date, or a date and time with its offset (`START_DATE`); null for anything else. */
function dateOf(text: string): Date | null {
  return START_DATE.test(text) && !Number.isNaN(Date.parse(text)) ? new Date(text) : null;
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

/** Where the export starts, and the created-since cutoff of the run (absent: none). */
interface Beginning {
  readonly position: ExportPosition;
  readonly createdSince?: Date;
}

/**
 * Where the export starts: the saved cursor when the state file has one (with the cutoff it keeps: `--created-since` may only repeat it), else the cutoff or
 * the start date; a message when none can be used.
 */
async function startOf(io: ZendeskImportCommandIo, args: CommandArgs): Promise<Beginning | string> {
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
      if (!state.success) return 'the state file holds no cursor';
      const kept = state.data.createdSince === undefined ? undefined : new Date(state.data.createdSince);
      if (kept !== undefined && Number.isNaN(kept.getTime())) return 'the state file holds a created-since cutoff that is no date';
      if (args.createdSince !== undefined && kept === undefined) return 'the state file was saved without --created-since: a later run cannot add a cutoff';
      if (args.createdSince !== undefined && kept !== undefined && args.createdSince.getTime() !== kept.getTime()) {
        return '--created-since differs from the cutoff the state file keeps: leave it out (a later run inherits it)';
      }
      return { position: { cursor: state.data.cursor }, ...(kept === undefined ? {} : { createdSince: kept }) };
    }
  }
  if (args.createdSince !== undefined) return { position: { startTime: args.createdSince }, createdSince: args.createdSince };
  return args.start === undefined ? 'the state file does not exist yet: the first run needs --start or --created-since' : { position: { startTime: args.start } };
}

/**
 * `node dist/main.js import zendesk ...` (ADR-0078 §1, §10, ADR-0079 §4): with the API's own environment and the `ZENDESK_*` variables, imports the tickets
 * of a Zendesk account into one organization, as the `SYSTEM` actor with reason `import`. It checks the arguments, the variables and the mapping before it
 * opens anything, then queues a run of the import engine from `--start`, `--created-since` (also the run's cutoff, kept in the state file for the later runs)
 * or the cursor in `--state` and drives it here until it ends (the export is collected
 * into stored items, never held in memory), refusing while the organization has another run in progress. It writes the operator's report from the run and
 * saves its cursor only when the run is complete (never in a dry run). SIGINT or SIGTERM cancels the run (`drive`) instead of leaving it in progress. Answers 0 when the run completed and no ticket failed (rejected and skipped ones
 * included: the report lists them), 1 otherwise, 64 for a usage error. Prints ids, codes and counts only (golden rule 7). With `--resync` it re-syncs the
 * comments already imported instead, storing no run (`runResync`, ADR-0106).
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
  if (parsed.resync) return runResync(io, parsed, connection, mapping);
  const beginning = await startOf(io, parsed);
  if (typeof beginning === 'string') return fail(beginning);
  const start = beginning.position;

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
    const finished = await services.inOrganization(tenantId, () =>
      queueAndDrive(services, io, { tenantId, args: parsed, start, ...(beginning.createdSince === undefined ? {} : { createdSince: beginning.createdSince }), connection, mapping, log }),
    );
    if ('refused' in finished) return fail(finished.refused);
    const { run, report } = finished;

    const finishedAt = services.clock.now();
    const saveCursor = !run.dryRun && parsed.state !== undefined && isCompleteRun(run) && run.cursor !== null && !('cursor' in start && start.cursor === run.cursor);
    if (saveCursor) {
      const kept = run.createdSince === null ? {} : { createdSince: run.createdSince.toISOString() };
      await io.files.write(parsed.state, `${JSON.stringify({ cursor: run.cursor, savedAt: finishedAt.toISOString(), ...kept }, null, 2)}\n`);
    }
    log.info('zendesk_import_finished', { runId: run.id, state: run.state, complete: report.complete, cursorSaved: saveCursor });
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

/**
 * `import zendesk --resync` (ADR-0106 §1): with the same connection and mapping as an import, writes again the comments of the organization's imported
 * tickets (`resyncZendeskTickets`), storing no run of the import engine; with `--files`, also the files their messages lost (ADR-0109). Writes the report
 * and one summary line; answers 0 when it reached the last ticket and none failed, 1 otherwise (interrupted, stopped by Zendesk, a ticket failed). Prints
 * ids, codes and counts only (golden rule 7).
 */
async function runResync(io: ZendeskImportCommandIo, args: CommandArgs, connection: ZendeskConnection, mapping: ZendeskMapping): Promise<number> {
  let opened: Awaited<ReturnType<ZendeskImportCommandIo['open']>>;
  try {
    opened = await io.open();
  } catch (error) {
    io.out.write(`zendesk_import_failed error=Cannot start the application (${classified(error)})\n`);
    return FAILED;
  }
  const interruption = listenForInterruption(io.signals);
  try {
    const { services } = opened;
    const tenantId = await services.organizationOf(args.organization);
    if (tenantId === undefined) {
      io.out.write('import zendesk: there is no organization with that id or slug\n');
      return FAILED;
    }
    const log = lineLogger(io.out);
    const startedAt = services.clock.now();
    const report = await services.inOrganization(tenantId, () =>
      resyncZendeskTickets({
        tenantId,
        dryRun: args.dryRun,
        files: args.files,
        connection,
        mapping,
        clock: services.clock,
        resyncerFor: (attachments) => services.resyncerFor(attachments),
        tickets: services.importedTickets,
        log,
        interrupted: () => interruption.signal !== undefined,
        correlationId: io.correlationId?.() ?? randomUUID(),
        ...(io.fetchImpl === undefined ? {} : { fetchImpl: io.fetchImpl }),
        ...(io.sleep === undefined ? {} : { sleep: io.sleep }),
      }),
    );
    const finishedAt = services.clock.now();
    log.info('zendesk_resync_finished', { dryRun: report.dryRun, complete: report.complete, ...(report.stopped === undefined ? {} : { stopped: report.stopped }), ...report.counts });
    if (args.report !== undefined) {
      const { mode, ...rest } = report;
      const document = { mode, system: 'zendesk', organization: tenantId, startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), ...rest };
      await io.files.write(args.report, `${JSON.stringify(document, null, 2)}\n`);
    }
    return report.complete ? 0 : FAILED;
  } catch (error) {
    io.out.write(`zendesk_import_failed error=${classified(error)}\n`);
    return FAILED;
  } finally {
    interruption.dispose();
    await opened.close();
  }
}

interface ForegroundInput {
  readonly tenantId: TenantId;
  readonly args: CommandArgs;
  readonly start: ExportPosition;
  readonly createdSince?: Date;
  readonly connection: ZendeskConnection;
  readonly mapping: ZendeskMapping;
  readonly log: AppLogger;
}

function refusalOf(error: QueueZendeskImportRunError): string {
  if (error instanceof ZendeskImportRunAlreadyActiveError) return 'the organization already has a Zendesk import run in progress: wait for it to end (or cancel it) before starting another';
  if (error instanceof InvalidZendeskImportRunError && error.field === 'createdSince') return error.reason === 'IN_THE_FUTURE' ? '--created-since is in the future' : `invalid --created-since (${error.reason ?? 'unknown'})`;
  return `cannot queue the run (${error.code})`;
}

/**
 * ADR-0079 §4: queues a run of the engine for the organization and drives it in this process, batch after batch, until it ends; then reads its report from
 * the stored run and its items. The batches are those the API's scheduler runs, with the command's connection; no task is scheduled for the run, so the
 * API never takes it. A fault (the database) fails the run instead of leaving it active with no one to drive it.
 */
async function queueAndDrive(
  services: ZendeskImportServices,
  io: ZendeskImportCommandIo,
  input: ForegroundInput,
): Promise<{ readonly refused: string } | { readonly run: ZendeskImportRunSnapshot; readonly report: ZendeskImportReport }> {
  const { tenantId, args, start, log } = input;
  const actor = { type: 'SYSTEM', tenantId, reason: IMPORT_REASON } as const;
  const queued = await services.queueRun.execute({
    actor,
    dryRun: args.dryRun,
    includeClosed: args.includeClosed,
    start: 'cursor' in start ? { kind: 'CURSOR', cursor: start.cursor } : { kind: 'START_TIME', startTime: start.startTime },
    ...(input.createdSince === undefined ? {} : { createdSince: input.createdSince }),
    correlationId: io.correlationId?.() ?? randomUUID(),
  });
  if (queued.isErr()) return { refused: refusalOf(queued.unwrapErr()) };
  const { runId } = queued.unwrap();
  log.info('zendesk_import_started', {
    organization: tenantId,
    runId,
    dryRun: args.dryRun,
    includeClosed: args.includeClosed,
    from: 'cursor' in start ? 'cursor' : 'date',
    ...(input.createdSince === undefined ? {} : { createdSince: input.createdSince.toISOString() }),
  });

  const engine = services.engineFor({
    connection: { connection: input.connection, mapping: input.mapping },
    logger: log,
    ...(io.fetchImpl === undefined ? {} : { fetchImpl: io.fetchImpl }),
    ...(io.sleep === undefined ? {} : { sleep: io.sleep }),
  });
  const interruption = listenForInterruption(io.signals);
  try {
    const sleep = io.sleep;
    const graceTimer = io.graceTimer ?? (sleep === undefined ? startGraceTimer : (ms: number): GraceTimer => ({ done: sleep(ms), cancel: () => undefined }));
    await drive(engine, { runId, tenantId }, { clock: services.clock, sleep: sleep ?? wait, graceTimer, log, interruption });
  } finally {
    interruption.dispose();
  }
  const found = await services.findRun(runId);
  if (found.isNone()) throw new Error('The run of the import is missing');
  const run = found.unwrap().toSnapshot();
  return { run, report: await buildZendeskImportReport(run, services.items) };
}

/** A signal the command received, once: `signalled` settles on the first, `forced` on the second (stop waiting for the batch in flight). */
interface Interruption {
  readonly signal: InterruptSignal | undefined;
  readonly signalled: Promise<void>;
  readonly forced: Promise<void>;
  dispose(): void;
}

function listenForInterruption(signals: ZendeskImportCommandIo['signals']): Interruption {
  let received: InterruptSignal | undefined;
  let count = 0;
  let onFirst = (): void => undefined;
  let onSecond = (): void => undefined;
  const signalled = new Promise<void>((resolve) => {
    onFirst = resolve;
  });
  const forced = new Promise<void>((resolve) => {
    onSecond = resolve;
  });
  const dispose = signals?.on((signal) => {
    count += 1;
    received ??= signal;
    if (count === 1) onFirst();
    else onSecond();
  });
  return {
    get signal() {
      return received;
    },
    signalled,
    forced,
    dispose: () => dispose?.(),
  };
}

interface DriveContext {
  readonly clock: Clock;
  readonly sleep: (ms: number) => Promise<void>;
  readonly graceTimer: (ms: number) => GraceTimer;
  readonly log: AppLogger;
  readonly interruption: Interruption;
}

/**
 * Calls the engine until the run ends, as the scheduler would: at once after a batch, after the pause Zendesk asked for (counting since when it keeps
 * pausing, so the engine bounds it), and on a fault gives the run up (FAILED, `RETRIES_EXHAUSTED`) at once instead of retrying it. A run that cannot be
 * given up either (the database is gone) is logged as left active; the stale-run handling reclaims it.
 *
 * Interrupted (SIGINT, SIGTERM): a pause ends at once; the batch in flight may finish within `INTERRUPT_GRACE_MS` (a second signal stops the wait); then
 * the run is asked to cancel and, when the batch finished, one more batch closes it as CANCELLED. Never a new batch of work after the signal. The grace
 * timer is cancelled however the drive ends, so a batch that finished first never leaves the process waiting it out.
 */
async function drive(engine: ReturnType<ZendeskImportServices['engineFor']>, target: { readonly runId: string; readonly tenantId: TenantId }, context: DriveContext): Promise<void> {
  const grace = graceAfterSignal(context);
  try {
    await driveBatches(engine, target, context, grace.over);
  } finally {
    grace.dispose();
  }
}

/**
 * One grace for the run, from the first signal: the batch in flight when it arrived gets it, never a new one; a second signal ends it. `dispose` cancels the
 * timer (and keeps a signal that comes after the drive ended from starting one).
 */
function graceAfterSignal(context: Pick<DriveContext, 'graceTimer' | 'interruption'>): { readonly over: Promise<'GRACE_OVER'>; dispose(): void } {
  let timer: GraceTimer | undefined;
  let disposed = false;
  const over = context.interruption.signalled
    .then(() => {
      if (disposed) return new Promise<void>(() => undefined);
      timer = context.graceTimer(INTERRUPT_GRACE_MS);
      return Promise.race([timer.done, context.interruption.forced]);
    })
    .then(() => 'GRACE_OVER' as const);
  return {
    over,
    dispose: () => {
      disposed = true;
      timer?.cancel();
    },
  };
}

async function driveBatches(
  engine: ReturnType<ZendeskImportServices['engineFor']>,
  target: { readonly runId: string; readonly tenantId: TenantId },
  context: DriveContext,
  graceOver: Promise<'GRACE_OVER'>,
): Promise<void> {
  const { clock, sleep, log, interruption } = context;
  const giveUp = async (): Promise<void> => {
    try {
      await engine.giveUp(target);
    } catch (error) {
      log.error('zendesk_import_run_left_active', { runId: target.runId, reason: classified(error) });
    }
  };
  /** The signal arrived: asks for the cancel and, when no batch is in flight any more, runs the batch that closes the run. */
  const cancel = async (batchFinished: boolean): Promise<void> => {
    log.warn('zendesk_import_interrupted', { runId: target.runId, signal: interruption.signal ?? 'unknown', finished: batchFinished });
    const requested = await engine.requestCancel(target);
    if (!requested || !batchFinished) return;
    try {
      await engine.advance(target);
    } catch (error) {
      log.error('zendesk_import_failed', { error: classified(error), runId: target.runId });
      await giveUp();
    }
  };
  const interrupted = (): boolean => interruption.signal !== undefined;
  /** Sleeps, ending at once when the command is interrupted. */
  const pause = (ms: number): Promise<void> => Promise.race([sleep(ms), interruption.signalled]);

  let deferredSince: Date | undefined;
  for (;;) {
    if (interrupted()) return cancel(true);
    const batch = engine.advance({ ...target, ...(deferredSince === undefined ? {} : { deferredSince }) }).then(
      (outcome) => ({ outcome }),
      (error: unknown) => ({ error }),
    );
    const settled = await Promise.race([batch, graceOver]);
    if (settled === 'GRACE_OVER') return cancel(false);
    if ('error' in settled) {
      log.error('zendesk_import_failed', { error: classified(settled.error), runId: target.runId });
      return giveUp();
    }
    const { outcome } = settled;
    const until = (at: Date): number => Math.max(0, at.getTime() - clock.now().getTime());
    switch (outcome.kind) {
      case 'COMPLETED':
        return;
      case 'DEFERRED':
        deferredSince ??= clock.now();
        await pause(until(outcome.until));
        break;
      case 'RESCHEDULED':
        deferredSince = undefined;
        if (until(outcome.runAt) > 0) await pause(until(outcome.runAt));
        break;
      case 'RETRY': // the engine never asks for it (a fault is thrown); should it, the run is not left active
        log.warn('zendesk_import_run_given_up', { runId: target.runId, reason: 'RETRY_REQUESTED' });
        return giveUp();
    }
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The real process: its environment and stdout, the files on disk (written to a temporary name, then renamed) and the application context. */
function defaultIo(): ZendeskImportCommandIo {
  return {
    env: process.env,
    out: process.stdout,
    signals: {
      on: (listener) => {
        const handlers = (['SIGINT', 'SIGTERM'] as const).map((signal) => [signal, () => listener(signal)] as const);
        for (const [signal, handler] of handlers) process.on(signal, handler);
        return () => {
          for (const [signal, handler] of handlers) process.off(signal, handler);
        };
      },
    },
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
