import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { InMemoryZendeskImportRunRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, None, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { IMPORT_REASON } from '../../../application/import-historical-ticket.js';
import type { ImportHistoricalTicketCommand, ImportHistoricalTicketError, ImportHistoricalTicketOutcome, ImportHistoricalTicketPreview } from '../../../application/import-historical-ticket.js';
import { QueueZendeskImportRun } from '../../../application/queue-zendesk-import-run.js';
import { ZendeskImportRunBatch } from '../zendesk-import-run.batch.js';
import { runZendeskImportCommand, startGraceTimer } from '../zendesk-import.command.js';
import type { ZendeskImportCommandIo } from '../zendesk-import.command.js';
import type { ZendeskImportServices } from '../zendesk-import.module.js';
import { fixedZendeskRunConnections } from '../zendesk-run-connections.js';
import { AGENT, BRAND_ID, FakeZendesk, PRODUCT_ID, REQUESTER, at, commentsPage, fakeSleeper, incrementalPage, json, notificationsPage, zdComment, zdTicket } from '../zendesk/__tests__/fake-zendesk.js';

const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const ENV = { ZENDESK_SUBDOMAIN: 'acme', ZENDESK_EMAIL: 'admin@acme.example', ZENDESK_API_TOKEN: 'secret-token-123', ZENDESK_REQUESTS_PER_MINUTE: '700' };
const MAPPING = JSON.stringify({ brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support@acme.example' } } });
const SYSTEM = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: IMPORT_REASON } as const;

type Answer = Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError> | Error;

/** The use case, played: imports every ticket with the next number, unless a test scripts another answer. */
class FakeImporter {
  readonly executed: ImportHistoricalTicketCommand[] = [];
  readonly previewed: ImportHistoricalTicketCommand[] = [];
  answer: Answer | undefined;
  execute(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>> {
    this.executed.push(command);
    if (this.answer instanceof Error) return Promise.reject(this.answer);
    return Promise.resolve(this.answer ?? Ok({ outcome: 'imported', ticketId: `t-${command.record.sourceId}`, number: `IBU-${this.executed.length}`, comments: command.record.comments.length, attachmentsSkipped: [] }));
  }
  preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, never>> {
    this.previewed.push(command);
    return Promise.resolve(Ok({ outcome: 'would_import', comments: command.record.comments.length }));
  }
  wasImported(): Promise<boolean> {
    return Promise.resolve(false); // nothing was imported before: solved and closed tickets stay left out
  }
}

/** The process's signals, played: a test sends one when it wants. */
class FakeSignals {
  readonly listeners = new Set<(signal: 'SIGINT' | 'SIGTERM') => void>();
  on(listener: (signal: 'SIGINT' | 'SIGTERM') => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  send(signal: 'SIGINT' | 'SIGTERM'): void {
    for (const listener of this.listeners) listener(signal);
  }
}

/** The grace the command gives the batch in flight once interrupted: a sleep this long never ends unless a test lets it. */
const GRACE_MS = 30_000;

describe('import zendesk (the command on the engine, ADR-0078 §1, §10, ADR-0079 §4)', () => {
  let clock: FakeClock;
  let zendesk: FakeZendesk;
  let importer: FakeImporter;
  let runs: InMemoryZendeskImportRunRepository;
  let items: InMemoryZendeskImportItemRepository;
  let queue: QueueZendeskImportRun;
  let files: Map<string, string>;
  let output: string[];
  let opened: number;
  let closed: number;
  let ranIn: TenantId[];
  let sleep: (ms: number) => Promise<void>;
  let fetchImpl: typeof fetch;
  let signals: FakeSignals;
  let graceTimer: ZendeskImportCommandIo['graceTimer'];
  /** Wraps the engine the command drives (a test that needs a fault the real batch cannot produce). */
  let engineOf: (engine: ReturnType<ZendeskImportServices['engineFor']>) => ReturnType<ZendeskImportServices['engineFor']>;

  const services = (): ZendeskImportServices => {
    const unitOfWork = new InMemoryUnitOfWork();
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    return {
      clock,
      importerFor: () => importer,
      organizationOf: (idOrSlug) => Promise.resolve(idOrSlug === 'acme' || idOrSlug === TEST_TENANT_ID ? TEST_TENANT_ID : undefined),
      inOrganization: (tenantId, work) => {
        ranIn.push(tenantId);
        return work();
      },
      queueRun: queue,
      engineFor: ({ connection, logger, fetchImpl: fetching, sleep: wait }) =>
        engineOf(new ZendeskImportRunBatch({ runs, items, connections: fixedZendeskRunConnections(connection), importerFor: () => importer, unitOfWork, contexts, clock, logger, ...(fetching === undefined ? {} : { fetchImpl: fetching }), ...(wait === undefined ? {} : { sleep: wait }) })),
      findRun: (runId) => runs.findById(runId),
      items,
    };
  };
  const io = (env: NodeJS.ProcessEnv = ENV): ZendeskImportCommandIo => ({
    env,
    out: { write: (text: string) => output.push(text) },
    files: {
      read: (path) => (files.has(path) ? Promise.resolve(files.get(path) as string) : Promise.reject(Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' }))),
      write: (path, content) => {
        files.set(path, content);
        return Promise.resolve();
      },
    },
    fetchImpl,
    sleep,
    signals,
    ...(graceTimer === undefined ? {} : { graceTimer }),
    correlationId: () => 'corr-1',
    open: () => {
      opened += 1;
      return Promise.resolve({ services: services(), close: () => Promise.resolve(void (closed += 1)) });
    },
  });
  const run = (args: string[], env?: NodeJS.ProcessEnv) => runZendeskImportCommand(['zendesk', ...args], io(env));
  const printed = () => output.join('');
  const report = () => JSON.parse(files.get('report.json') ?? '{}') as Record<string, unknown>;

  /** One open ticket with one comment, on one export page that ends the export with cursor `c1`, and the same ticket asked again by id. */
  const oneTicket = (cursor = 'c1') => {
    zendesk
      .on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 101, group_id: null })], cursor, true)))
      .on(at('/api/v2/tickets/101.json'), json({ ticket: zdTicket({ id: 101, group_id: null }) }))
      .on(at('/api/v2/tickets/101/comments.json'), json(commentsPage([zdComment()])))
      .on(at('/api/v2/email_notifications.json'), json(notificationsPage([])))
      .on(at('/api/v2/tickets/101/side_conversations.json'), json({ side_conversations: [] }))
      .on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }));
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-22T12:00:00Z'));
    zendesk = new FakeZendesk();
    importer = new FakeImporter();
    runs = new InMemoryZendeskImportRunRepository();
    items = new InMemoryZendeskImportItemRepository();
    queue = new QueueZendeskImportRun(runs, new InMemoryScheduler(new FakeIdGenerator()), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
    files = new Map([['mapping.json', MAPPING]]);
    output = [];
    opened = 0;
    closed = 0;
    ranIn = [];
    sleep = () => Promise.resolve();
    fetchImpl = zendesk.fetch;
    signals = new FakeSignals();
    graceTimer = undefined;
    engineOf = (engine) => engine;
  });

  describe('refuses before it connects anywhere', () => {
    it('prints the usage for --help and answers 0', async () => {
      expect(await run(['--help'])).toBe(0);
      expect(printed()).toContain('usage: import zendesk --organization <id|slug> --mapping <file>');
      expect(opened).toBe(0);
    });

    it.each([
      ['no organization', ['--mapping', 'mapping.json', '--start', '2026-01-01']],
      ['no mapping', ['--organization', 'acme', '--start', '2026-01-01']],
      ['neither a start nor a state file', ['--organization', 'acme', '--mapping', 'mapping.json']],
      ['an unknown flag', ['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--force']],
      ['a flag without its value', ['--organization', 'acme', '--mapping', 'mapping.json', '--start']],
      ['a start that is not a date', ['--organization', 'acme', '--mapping', 'mapping.json', '--start', 'yesterday']],
      ['a created-since cutoff that is not a date', ['--organization', 'acme', '--mapping', 'mapping.json', '--created-since', 'last year']],
      ['both a start and a created-since cutoff', ['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--created-since', '2026-01-01']],
    ])('answers a usage error (64) for %s', async (_, args) => {
      expect(await run(args)).toBe(64);
      expect(printed()).toContain('usage: import zendesk');
      expect(opened).toBe(0);
      expect(zendesk.requests).toEqual([]);
    });

    it('answers 64 for another import system', async () => {
      expect(await runZendeskImportCommand(['freshdesk'], io())).toBe(64);
    });

    it('names the environment variables that are missing or malformed, never their values', async () => {
      expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01'], { ...ENV, ZENDESK_EMAIL: 'not-an-address', ZENDESK_API_TOKEN: undefined, ZENDESK_REQUESTS_PER_MINUTE: 'many' })).toBe(1);
      expect(printed()).toContain('ZENDESK_EMAIL');
      expect(printed()).toContain('ZENDESK_API_TOKEN');
      expect(printed()).toContain('ZENDESK_REQUESTS_PER_MINUTE');
      expect(printed()).not.toContain('not-an-address');
      expect(opened).toBe(0);
    });

    it('refuses a mapping file that is not valid, pointing at the field and not repeating its value', async () => {
      files.set('mapping.json', JSON.stringify({ brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'private-value' } } }));
      expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01'])).toBe(1);
      expect(printed()).toContain(`/brands/${BRAND_ID}/mailboxAddress`);
      expect(printed()).not.toContain('private-value');
      expect(opened).toBe(0);
    });

    it('refuses a mapping file it cannot read or that is not JSON', async () => {
      expect(await run(['--organization', 'acme', '--mapping', 'missing.json', '--start', '2026-01-01'])).toBe(1);
      files.set('broken.json', '{ brands');
      expect(await run(['--organization', 'acme', '--mapping', 'broken.json', '--start', '2026-01-01'])).toBe(1);
      expect(opened).toBe(0);
    });
  });

  it('refuses an organization that does not exist, and closes what it opened', async () => {
    expect(await run(['--organization', 'nobody', '--mapping', 'mapping.json', '--start', '2026-01-01'])).toBe(1);
    expect(printed()).toContain('no organization');
    expect(closed).toBe(1);
    expect(zendesk.requests).toEqual([]);
  });

  it('imports into the organization through a stored run, writes the report and saves the cursor once the export was handled, then answers 0', async () => {
    oneTicket();
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--state', 'state.json', '--report', 'report.json'])).toBe(0);
    expect(ranIn).toEqual([TEST_TENANT_ID]);
    const runId = report()['runId'] as string;
    expect(runs.snapshotOf(runId)).toMatchObject({ state: 'COMPLETED', dryRun: false, includeClosed: false, start: { kind: 'START_TIME', startTime: new Date('2026-01-01T00:00:00Z') }, cursor: 'c1', startedBy: { kind: 'SYSTEM' } });
    expect(importer.executed.map((command) => [command.record.sourceId, command.actor, command.correlationId])).toEqual([['101', SYSTEM, runId]]);
    expect(importer.executed[0]?.record).not.toHaveProperty('ownerTeamId'); // no group: the product's help desk
    expect(zendesk.requestsTo(INCREMENTAL)[0]?.url.searchParams.get('start_time')).toBe(String(Date.parse('2026-01-01T00:00:00Z') / 1000));
    expect(JSON.parse(files.get('state.json') ?? '{}')).toEqual({ cursor: 'c1', savedAt: '2026-10-22T12:00:00.000Z' });
    expect(report()).toMatchObject({
      system: 'zendesk',
      organization: TEST_TENANT_ID,
      state: 'COMPLETED',
      dryRun: false,
      complete: true,
      includeClosed: false,
      start: { from: 'date', startTime: '2026-01-01T00:00:00.000Z' },
      cursor: 'c1',
      cursorSaved: true,
      counts: { read: 1, imported: 1, failed: 0 },
      sideConversations: { tickets: 0, total: 0 },
    });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'imported', number: 'IBU-1', comments: 1 }]);
    const everything = printed() + (files.get('report.json') ?? '');
    for (const secret of [REQUESTER.email, REQUESTER.name, 'Cannot log in', 'Hello there', ENV.ZENDESK_API_TOKEN]) expect(everything).not.toContain(secret);
    expect(printed()).toContain(`zendesk_import_finished runId=${runId} state=COMPLETED`);
    expect(closed).toBe(1);
  });

  it('resumes from the saved cursor, ignoring the start date', async () => {
    oneTicket('c2');
    files.set('state.json', JSON.stringify({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z' }));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--state', 'state.json', '--include-closed'])).toBe(0);
    expect(zendesk.requestsTo(INCREMENTAL).map((request) => [request.url.searchParams.get('cursor'), request.url.searchParams.has('start_time')])).toEqual([['c1', false]]);
    expect(JSON.parse(files.get('state.json') ?? '{}')).toMatchObject({ cursor: 'c2' });
  });

  // ADR-0079 «Actualización (2026-10-25)»: the first run sets the cutoff and the start; the state file keeps it for the later runs.
  describe('--created-since', () => {
    const args = ['--organization', 'acme', '--mapping', 'mapping.json', '--state', 'state.json', '--report', 'report.json'];

    it('starts a first run at the cutoff, leaves out the older tickets and keeps the cutoff in the state file and the report', async () => {
      oneTicket();
      zendesk.on(
        at(INCREMENTAL),
        json(incrementalPage([zdTicket({ id: 101, group_id: null, created_at: '2026-09-01T10:00:00Z' }), zdTicket({ id: 102, created_at: '2025-12-31T23:00:00Z' })], 'c1', true)),
      );

      expect(await run([...args, '--created-since', '2026-01-01'])).toBe(0);

      const cutoff = new Date('2026-01-01T00:00:00Z');
      const runId = report()['runId'] as string;
      expect(runs.snapshotOf(runId)).toMatchObject({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
      expect(zendesk.requestsTo(INCREMENTAL)[0]?.url.searchParams.get('start_time')).toBe(String(cutoff.getTime() / 1000));
      expect(JSON.parse(files.get('state.json') ?? '{}')).toEqual({ cursor: 'c1', savedAt: '2026-10-22T12:00:00.000Z', createdSince: '2026-01-01T00:00:00.000Z' });
      expect(report()).toMatchObject({ createdSince: '2026-01-01T00:00:00.000Z', counts: { read: 2, imported: 1, leftOut: { created_before_start: 1 } } });
      expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'imported', number: 'IBU-1', comments: 1 }]);
    });

    it.each([
      ['without the flag', []],
      ['with the same cutoff again', ['--created-since', '2026-01-01T00:00:00Z']],
    ])('resumes from the state file with the cutoff it keeps, %s', async (_, flag) => {
      oneTicket('c2');
      files.set('state.json', JSON.stringify({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z', createdSince: '2026-01-01T00:00:00.000Z' }));

      expect(await run([...args, ...flag])).toBe(0);

      expect(runs.snapshotOf(report()['runId'] as string)).toMatchObject({ start: { kind: 'CURSOR', cursor: 'c1' }, createdSince: new Date('2026-01-01T00:00:00Z') });
      expect(JSON.parse(files.get('state.json') ?? '{}')).toMatchObject({ cursor: 'c2', createdSince: '2026-01-01T00:00:00.000Z' });
    });

    it.each([
      ['another cutoff than the state file keeps', { cursor: 'c1', createdSince: '2026-01-01T00:00:00.000Z' }, 'differs from the cutoff the state file keeps'],
      ['a cutoff when the state file keeps none', { cursor: 'c1' }, 'saved without --created-since'],
      ['a state file whose cutoff is no date', { cursor: 'c1', createdSince: 'soon' }, 'cutoff that is no date'],
    ])('refuses %s before it opens anything', async (_, state, message) => {
      files.set('state.json', JSON.stringify(state));

      expect(await run([...args, '--created-since', '2026-02-01'])).toBe(1);

      expect(printed()).toContain(message);
      expect(opened).toBe(0);
    });

    it('refuses a cutoff in the future, answering 1, and reads nothing from Zendesk', async () => {
      expect(await run([...args, '--created-since', '2026-10-23'])).toBe(1);

      expect(printed()).toContain('--created-since is in the future');
      expect(zendesk.requests).toEqual([]);
      expect(await runs.latest()).toEqual(None);
    });
  });

  it('refuses a state file that holds no cursor', async () => {
    files.set('state.json', JSON.stringify({ position: 3 }));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--state', 'state.json'])).toBe(1);
    expect(opened).toBe(0);
  });

  // ADR-0079 §4: one active run per organization, so the command and the panel never drive the same organization at once.
  it('refuses, answering 1, while the organization has a run queued or running, and reads nothing from Zendesk', async () => {
    oneTicket();
    expect((await queue.execute({ actor: SYSTEM, dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'c0' }, correlationId: 'other' })).isOk()).toBe(true);
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--report', 'report.json'])).toBe(1);
    expect(printed()).toContain('import zendesk: the organization already has a Zendesk import run in progress');
    expect(zendesk.requests).toEqual([]);
    expect(files.has('report.json')).toBe(false);
    expect(closed).toBe(1);
  });

  it('waits out a pause Zendesk asks for and goes on, in the foreground', async () => {
    oneTicket();
    zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': '42' }), json(incrementalPage([zdTicket({ id: 101, group_id: null })], 'c1', true)));
    const sleeper = fakeSleeper(clock);
    sleep = sleeper.sleep;
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--report', 'report.json'])).toBe(0);
    expect(sleeper.waits).toContain(42_000);
    expect(report()).toMatchObject({ complete: true, counts: { imported: 1 } });
    expect(printed()).toContain('zendesk_import_run_paused');
  });

  it('keeps the saved cursor and answers 1 when Zendesk refuses the export, reporting why the run failed', async () => {
    zendesk.on(at(INCREMENTAL), json({ error: 'Couldn’t authenticate you' }, 401));
    files.set('state.json', JSON.stringify({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z' }));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--state', 'state.json', '--report', 'report.json'])).toBe(1);
    expect(JSON.parse(files.get('state.json') ?? '{}')).toEqual({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z' });
    expect(report()).toMatchObject({ state: 'FAILED', failureReason: 'ZENDESK_UNAUTHORIZED', complete: false, cursorSaved: false, start: { from: 'cursor' } });
    expect(report()).not.toHaveProperty('cursor');
    expect(printed()).toContain('zendesk_import_run_zendesk_refused');
  });

  it('saves no cursor and answers 1 when a ticket failed, though the run completed', async () => {
    oneTicket();
    importer.answer = Err(new ConcurrencyError('Ticket', 't-101'));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--state', 'state.json', '--report', 'report.json'])).toBe(1);
    expect(files.has('state.json')).toBe(false);
    expect(report()).toMatchObject({ state: 'COMPLETED', complete: false, cursorSaved: false, counts: { failed: 1 } });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'failed', error: 'CONCURRENT_MODIFICATION' }]);
  });

  it('fails the run on a fault instead of leaving it active, reports the tickets it did not reach and answers 1', async () => {
    oneTicket();
    importer.answer = new Error('connection reset');
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--report', 'report.json'])).toBe(1);
    expect(printed()).toContain('zendesk_import_failed error=Error');
    expect(printed()).not.toContain('connection reset');
    expect(report()).toMatchObject({ state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED', complete: false, counts: { failed: 1 } });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'not_attempted' }]);
    expect((await runs.findActive()).isNone()).toBe(true);
  });

  describe('interrupted (SIGINT, SIGTERM)', () => {
    const args = ['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--state', 'state.json', '--report', 'report.json'];
    /** Sends `signal` when the command first asks Zendesk for `path`. */
    const signalOn = (path: string, signal: 'SIGINT' | 'SIGTERM') => {
      let sent = false;
      fetchImpl = (input, init) => {
        if (!sent && new URL(String(input instanceof Request ? input.url : input)).pathname === path) {
          sent = true;
          signals.send(signal);
        }
        return zendesk.fetch(input, init);
      };
    };

    it.each(['SIGINT', 'SIGTERM'] as const)('on %s finishes the batch in flight, cancels the run and answers 1, saving no cursor', async (signal) => {
      oneTicket();
      sleep = (ms) => (ms >= GRACE_MS ? new Promise<void>(() => undefined) : Promise.resolve());
      signalOn(INCREMENTAL, signal);

      expect(await run(args)).toBe(1);

      expect(importer.executed).toEqual([]); // the page in flight was collected; no batch began after the signal
      expect(report()).toMatchObject({ state: 'CANCELLED', complete: false, cursorSaved: false, counts: { read: 1, imported: 0 } });
      expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'not_attempted' }]);
      expect(files.has('state.json')).toBe(false);
      expect((await runs.findActive()).isNone()).toBe(true);
      expect(printed()).toMatch(new RegExp(`zendesk_import_interrupted runId=\\S+ signal=${signal}`));
      expect(signals.listeners.size).toBe(0);
    });

    it('waits for the batch in flight a bounded time only: then it asks for the cancel and answers 1, the run left to end on its own', async () => {
      oneTicket();
      const hung = '/api/v2/tickets/101/comments.json';
      fetchImpl = (input, init) => {
        if (new URL(String(input instanceof Request ? input.url : input)).pathname === hung) {
          signals.send('SIGINT');
          return new Promise<Response>(() => undefined); // the batch never finishes
        }
        return zendesk.fetch(input, init);
      };

      expect(await run(args)).toBe(1);

      const [active] = [...(await runs.findActive()).map((found) => found.toSnapshot()).match({ Some: (snapshot) => [snapshot], None: () => [] })];
      expect(active).toMatchObject({ state: 'RUNNING', cancelRequested: true });
      expect(printed()).toContain('zendesk_import_interrupted');
      expect(printed()).toContain('finished=false');
    });

    // P1b review: the grace must not keep the process alive once the batch finished first, and a second signal stops the wait.
    it('cancels the grace timer when the batch in flight finishes first', async () => {
      oneTicket();
      const timers: Array<{ ms: number; cancelled: boolean }> = [];
      graceTimer = (ms) => {
        const timer = { ms, cancelled: false };
        timers.push(timer);
        return { done: new Promise<void>(() => undefined), cancel: () => void (timer.cancelled = true) };
      };
      signalOn(INCREMENTAL, 'SIGINT');

      expect(await run(args)).toBe(1);

      expect(timers).toEqual([{ ms: GRACE_MS, cancelled: true }]);
      expect(report()).toMatchObject({ state: 'CANCELLED' });
    });

    it('stops waiting for a batch that hangs at the second signal, asking for the cancel at once', async () => {
      oneTicket();
      graceTimer = () => ({ done: new Promise<void>(() => undefined), cancel: () => undefined }); // the grace never ends by itself
      fetchImpl = (input, init) => {
        if (new URL(String(input instanceof Request ? input.url : input)).pathname === '/api/v2/tickets/101/comments.json') {
          signals.send('SIGINT');
          signals.send('SIGTERM');
          return new Promise<Response>(() => undefined);
        }
        return zendesk.fetch(input, init);
      };

      expect(await run(args)).toBe(1);

      expect((await runs.findActive()).unwrap().toSnapshot()).toMatchObject({ state: 'RUNNING', cancelRequested: true });
      expect(printed()).toContain('finished=false');
    });

    it('ends a pause at once when interrupted, without waiting it out', async () => {
      oneTicket();
      zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': '3600' }));
      const waits: number[] = [];
      sleep = (ms) => {
        waits.push(ms);
        if (ms === 3_600_000) signals.send('SIGINT');
        return ms >= GRACE_MS ? new Promise<void>(() => undefined) : Promise.resolve();
      };

      expect(await run(args)).toBe(1);

      expect(waits).toContain(3_600_000);
      expect(report()).toMatchObject({ state: 'CANCELLED' });
    });
  });

  describe('when the run cannot be given up', () => {
    it('logs the run left active with the code of the fault, never its message, and answers 1', async () => {
      oneTicket();
      engineOf = (engine) => ({
        advance: () => Promise.reject(new Error('connection reset by 10.0.0.7')),
        giveUp: () => Promise.reject(Object.assign(new Error('pool closed for mongodb://user:pw@db'), { name: 'MongoNetworkError' })),
        requestCancel: (target) => engine.requestCancel(target),
      });

      expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01'])).toBe(1);

      expect(printed()).toMatch(/zendesk_import_run_left_active runId=\S+ reason=MongoNetworkError/);
      expect(printed()).not.toContain('pool closed');
      expect(printed()).not.toContain('10.0.0.7');
    });

    it('logs why it gives up a run whose batch asked to be retried, then fails it', async () => {
      oneTicket();
      engineOf = (engine) => ({ advance: () => Promise.resolve(TaskOutcome.retry()), giveUp: (target) => engine.giveUp(target), requestCancel: (target) => engine.requestCancel(target) });

      expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--report', 'report.json'])).toBe(1);

      expect(printed()).toMatch(/zendesk_import_run_given_up runId=\S+ reason=RETRY_REQUESTED/);
      expect(report()).toMatchObject({ state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
    });
  });

  it('runs a dry run through the checks only: no import, no saved cursor, and a report of what would happen', async () => {
    oneTicket();
    expect(await run(['--organization', TEST_TENANT_ID, '--mapping', 'mapping.json', '--start', '2026-01-01T08:30:00-03:00', '--state', 'state.json', '--report', 'report.json', '--dry-run'])).toBe(0);
    expect(importer.executed).toEqual([]);
    expect(importer.previewed.map((command) => command.record.sourceId)).toEqual(['101']);
    expect(files.has('state.json')).toBe(false);
    expect(report()).toMatchObject({ dryRun: true, cursor: 'c1', cursorSaved: false, start: { from: 'date', startTime: '2026-01-01T11:30:00.000Z' }, counts: { wouldImport: 1 } });
  });
});

/** The real grace timer: it never holds the process by itself, and a cancelled one never ends. */
describe('startGraceTimer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ends after its time unless cancelled', async () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    const kept = startGraceTimer(30_000);
    const cancelled = startGraceTimer(30_000);
    void kept.done.then(() => ended.push('kept'));
    void cancelled.done.then(() => ended.push('cancelled'));
    cancelled.cancel();

    await vi.advanceTimersByTimeAsync(30_000);

    expect(ended).toEqual(['kept']);
  });
});
