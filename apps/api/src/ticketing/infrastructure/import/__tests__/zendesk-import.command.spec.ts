import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { ImportHistoricalTicketCommand, ImportHistoricalTicketOutcome, ImportHistoricalTicketPreview } from '../../../application/import-historical-ticket.js';
import { runZendeskImportCommand } from '../zendesk-import.command.js';
import type { ZendeskImportCommandIo } from '../zendesk-import.command.js';
import type { ZendeskImportServices } from '../zendesk-import.module.js';
import { AGENT, BRAND_ID, FakeZendesk, PRODUCT_ID, REQUESTER, at, commentsPage, incrementalPage, json, notificationsPage, zdComment, zdTicket } from '../zendesk/__tests__/fake-zendesk.js';

const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const ENV = { ZENDESK_SUBDOMAIN: 'acme', ZENDESK_EMAIL: 'admin@acme.example', ZENDESK_API_TOKEN: 'secret-token-123', ZENDESK_REQUESTS_PER_MINUTE: '700' };
const MAPPING = JSON.stringify({ brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support@acme.example' } } });

/** The use case, played: imports every ticket with the next number. */
class FakeImporter {
  readonly executed: ImportHistoricalTicketCommand[] = [];
  readonly previewed: ImportHistoricalTicketCommand[] = [];
  execute(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketOutcome, never>> {
    this.executed.push(command);
    return Promise.resolve(Ok({ outcome: 'imported', ticketId: `t-${command.record.sourceId}`, number: `IBU-${this.executed.length}`, comments: command.record.comments.length, attachmentsSkipped: [] }));
  }
  preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, never>> {
    this.previewed.push(command);
    return Promise.resolve(Ok({ outcome: 'would_import', comments: command.record.comments.length }));
  }
  wasImported(): Promise<boolean> {
    return Promise.resolve(false); // nothing was imported before: solved and closed tickets stay left out
  }
}

describe('import zendesk (the command, ADR-0078 §1, §10)', () => {
  let zendesk: FakeZendesk;
  let importer: FakeImporter;
  let files: Map<string, string>;
  let output: string[];
  let opened: number;
  let closed: number;
  let ranIn: TenantId[];

  const services = (): ZendeskImportServices => ({
    clock: new FakeClock(new Date('2026-10-22T12:00:00Z')),
    importerFor: () => importer,
    organizationOf: (idOrSlug) => Promise.resolve(idOrSlug === 'acme' || idOrSlug === TEST_TENANT_ID ? TEST_TENANT_ID : undefined),
    inOrganization: (tenantId, work) => {
      ranIn.push(tenantId);
      return work();
    },
  });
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
    fetchImpl: zendesk.fetch,
    sleep: () => Promise.resolve(),
    correlationId: () => 'run-1',
    open: () => {
      opened += 1;
      return Promise.resolve({ services: services(), close: () => Promise.resolve(void (closed += 1)) });
    },
  });
  const run = (args: string[], env?: NodeJS.ProcessEnv) => runZendeskImportCommand(['zendesk', ...args], io(env));
  const printed = () => output.join('');

  /** One open ticket with one comment, on one export page that ends the export with cursor `c1`. */
  const oneTicket = (cursor = 'c1') => {
    zendesk
      .on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 101, group_id: null })], cursor, true)))
      .on(at('/api/v2/tickets/101/comments.json'), json(commentsPage([zdComment()])))
      .on(at('/api/v2/email_notifications.json'), json(notificationsPage([])))
      .on(at('/api/v2/tickets/101/side_conversations.json'), json({ side_conversations: [] }))
      .on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }));
  };

  beforeEach(() => {
    zendesk = new FakeZendesk();
    importer = new FakeImporter();
    files = new Map([['mapping.json', MAPPING]]);
    output = [];
    opened = 0;
    closed = 0;
    ranIn = [];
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

  it('imports into the organization, writes the report and saves the cursor once the export was handled, then answers 0', async () => {
    oneTicket();
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--state', 'state.json', '--report', 'report.json'])).toBe(0);
    expect(ranIn).toEqual([TEST_TENANT_ID]);
    expect(importer.executed.map((command) => [command.record.sourceId, command.actor, command.correlationId])).toEqual([['101', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' }, 'run-1']]);
    expect(importer.executed[0]?.record).not.toHaveProperty('ownerTeamId'); // no group: the product's help desk
    expect(zendesk.requestsTo(INCREMENTAL)[0]?.url.searchParams.get('start_time')).toBe(String(Date.parse('2026-01-01T00:00:00Z') / 1000));
    expect(JSON.parse(files.get('state.json') ?? '{}')).toEqual({ cursor: 'c1', savedAt: '2026-10-22T12:00:00.000Z' });
    const report = JSON.parse(files.get('report.json') ?? '{}') as Record<string, unknown>;
    expect(report).toMatchObject({ system: 'zendesk', organization: TEST_TENANT_ID, dryRun: false, complete: true, includeClosed: false, start: { from: 'date', startTime: '2026-01-01T00:00:00.000Z' }, cursor: 'c1', cursorSaved: true, counts: { read: 1, imported: 1 } });
    expect(report['tickets']).toEqual([{ zendeskId: '101', outcome: 'imported', number: 'IBU-1', comments: 1 }]);
    const everything = printed() + (files.get('report.json') ?? '');
    for (const secret of [REQUESTER.email, REQUESTER.name, 'Cannot log in', 'Hello there', ENV.ZENDESK_API_TOKEN]) expect(everything).not.toContain(secret);
    expect(printed()).toContain('zendesk_import_finished');
    expect(closed).toBe(1);
  });

  it('resumes from the saved cursor, ignoring the start date', async () => {
    oneTicket('c2');
    files.set('state.json', JSON.stringify({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z' }));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--start', '2026-01-01', '--state', 'state.json', '--include-closed'])).toBe(0);
    expect(zendesk.requestsTo(INCREMENTAL).map((request) => [request.url.searchParams.get('cursor'), request.url.searchParams.has('start_time')])).toEqual([['c1', false]]);
    expect(JSON.parse(files.get('state.json') ?? '{}')).toMatchObject({ cursor: 'c2' });
  });

  it('refuses a state file that holds no cursor', async () => {
    files.set('state.json', JSON.stringify({ position: 3 }));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--state', 'state.json'])).toBe(1);
    expect(opened).toBe(0);
  });

  it('keeps the saved cursor and answers 1 when Zendesk cannot be read', async () => {
    zendesk.on(at(INCREMENTAL), json({ error: 'Couldn’t authenticate you' }, 401));
    files.set('state.json', JSON.stringify({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z' }));
    expect(await run(['--organization', 'acme', '--mapping', 'mapping.json', '--state', 'state.json', '--report', 'report.json'])).toBe(1);
    expect(JSON.parse(files.get('state.json') ?? '{}')).toEqual({ cursor: 'c1', savedAt: '2026-10-21T12:00:00.000Z' });
    expect(JSON.parse(files.get('report.json') ?? '{}')).toMatchObject({ complete: false, cursorSaved: false, sourceFailure: { kind: 'UNAUTHORIZED', endpoint: 'incremental_tickets', status: 401 } });
    expect(printed()).toContain('zendesk_import_source_failed');
  });

  it('runs a dry run through the checks only: no import, no saved cursor, and a report of what would happen', async () => {
    oneTicket();
    expect(await run(['--organization', TEST_TENANT_ID, '--mapping', 'mapping.json', '--start', '2026-01-01T08:30:00-03:00', '--state', 'state.json', '--report', 'report.json', '--dry-run'])).toBe(0);
    expect(importer.executed).toEqual([]);
    expect(importer.previewed.map((command) => command.record.sourceId)).toEqual(['101']);
    expect(files.has('state.json')).toBe(false);
    expect(JSON.parse(files.get('report.json') ?? '{}')).toMatchObject({ dryRun: true, cursor: 'c1', cursorSaved: false, start: { from: 'date', startTime: '2026-01-01T11:30:00.000Z' }, counts: { wouldImport: 1 } });
  });
});
