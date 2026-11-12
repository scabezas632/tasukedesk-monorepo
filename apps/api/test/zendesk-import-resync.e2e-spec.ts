import { randomBytes } from 'node:crypto';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { runZendeskImportCommand } from '../src/ticketing/infrastructure/import/zendesk-import.command.js';
import type { ZendeskImportCommandIo } from '../src/ticketing/infrastructure/import/zendesk-import.command.js';
import { ZendeskImportModule } from '../src/ticketing/infrastructure/import/zendesk-import.module.js';
import type { ZendeskImportServices } from '../src/ticketing/infrastructure/import/zendesk-import.module.js';
import { AGENT, BRAND_ID, FakeZendesk, REQUESTER, at, cdnFile, commentsPage, incrementalPage, json, notificationsPage, redirect, zdComment, zdTicket } from '../src/ticketing/infrastructure/import/zendesk/__tests__/fake-zendesk.js';
import { ZENDESK_IMPORT_SERVICES } from '../src/ticketing/ticketing.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';

const SUPPORT = 'soporte@acme.example.com';
const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const ENV = { ZENDESK_SUBDOMAIN: 'acme', ZENDESK_EMAIL: 'admin@acme.example', ZENDESK_API_TOKEN: 'secret-token-123', ZENDESK_REQUESTS_PER_MINUTE: '2500' };
const SCREENSHOT = 'https://acme.zendesk.com/attachments/token/img/?name=image001.png';
const OLD_BODY = 'Me sale esto:   \n\n\n\nGracias';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * `import zendesk --resync` through the real application (ADR-0106): a ticket imported before ADR-0105 is written again as an import writes it today,
 * after a dry run that changes nothing, and a second run takes nothing; no run of the import engine is ever stored.
 */
describe('import zendesk --resync through the app', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
    imports: [ZendeskImportModule],
  });
  const { w } = world;
  let zendesk: FakeZendesk;
  let files: Map<string, string>;
  let output: string;

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'attachments', 'scheduled_tasks', 'ticket_activity', 'zendesk_import_runs', 'zendesk_import_items'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    await connectMailbox(w, await world.productAdminOf(w.productA), google, SUPPORT, w.productA);
    files = new Map([['mapping.json', JSON.stringify({ brands: { [BRAND_ID]: { productId: w.productA, mailboxAddress: SUPPORT } } })]]);
    output = '';
  });

  const io = (): ZendeskImportCommandIo => ({
    env: ENV,
    out: { write: (text: string) => (output += text) },
    files: {
      read: (path) => (files.has(path) ? Promise.resolve(files.get(path) as string) : Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))),
      write: (path, content) => Promise.resolve(void files.set(path, content)),
    },
    fetchImpl: (input, init) => zendesk.fetch(input, init),
    sleep: () => Promise.resolve(),
    open: () => Promise.resolve({ services: w.app.app.get<ZendeskImportServices>(ZENDESK_IMPORT_SERVICES, { strict: false }), close: () => Promise.resolve() }),
  });
  const command = (...args: string[]) => runZendeskImportCommand(['zendesk', '--organization', 'default', '--mapping', 'mapping.json', ...args], io());
  const report = () => JSON.parse(files.get('report.json') ?? '{}') as Record<string, unknown>;

  /** Zendesk ticket 101 with the customer's comment `customer` and the agent's answer, and every request a read of it makes. */
  const zendeskHas = (customer: Record<string, unknown>) => {
    zendesk = new FakeZendesk();
    const ticket = zdTicket({ id: 101, group_id: null, updated_at: '2026-09-01T12:00:00Z' });
    zendesk
      .on(at(INCREMENTAL), json(incrementalPage([ticket], 'c1', true)))
      .on(at('/api/v2/tickets/101.json'), json({ ticket }))
      .on(at('/api/v2/tickets/101/comments.json', { include_inline_images: 'true' }), json(commentsPage([customer, zdComment({ id: 5002, author_id: 2, plain_body: 'We are checking it', created_at: '2026-09-01T11:00:00Z' })])))
      .on(at('/api/v2/email_notifications.json'), json(notificationsPage([])))
      .on(at('/api/v2/tickets/101/side_conversations.json'), json({ side_conversations: [] }))
      .on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }))
      .on(at('/attachments/token/img/'), redirect('https://p13.zdusercontent.com/attachment/88/img')) // a file's content_url answers from the CDN, as Zendesk's does
      .on(at('/attachment/88/img', {}, 'p13.zdusercontent.com'), cdnFile(PNG));
  };
  const screenshotComment = () =>
    zdComment({
      id: 5001,
      author_id: 1,
      plain_body: 'Me sale esto:\n\n[image001.png]\n\nGracias',
      html_body: `<p>Me sale esto:</p><p><img src="${SCREENSHOT}" alt="Captura"></p><p>Gracias</p>`,
      created_at: '2026-09-01T10:00:00Z',
      attachments: [{ id: 88, file_name: 'image001.png', content_type: 'image/png', size: PNG.length, content_url: SCREENSHOT, inline: true }],
    });

  /** Imports ticket 101 and leaves it as an import before ADR-0105 left it: the text with its blanks, no inline image, no importer version. */
  const importedBeforeAdr0105 = async (): Promise<{ readonly ticketId: string; readonly messages: () => Promise<Array<Record<string, unknown>>> }> => {
    zendeskHas(zdComment({ id: 5001, author_id: 1, plain_body: 'Me sale esto:\n\nGracias', created_at: '2026-09-01T10:00:00Z' }));
    expect(await command('--start', '2026-01-01', '--state', 'state.json')).toBe(0);
    const ticket = await w.connection.collection('tickets').findOne({ externalId: 'zendesk:101' });
    await w.connection.collection('messages').updateMany({ ticketId: ticket?._id }, { $unset: { importVersion: '' } });
    await w.connection.collection('messages').updateOne({ ticketId: ticket?._id, externalId: 'zendesk:5001' }, { $set: { 'pii.body': OLD_BODY } });
    return {
      ticketId: fromBinary(ticket?._id as never),
      messages: () => w.connection.collection('messages').find({ ticketId: ticket?._id }).sort({ createdAt: 1 }).toArray(),
    };
  };

  it('previews, then writes the comments again with their inline images in place, silently and without a run of the import engine; a second run takes nothing', async () => {
    const { ticketId, messages } = await importedBeforeAdr0105();
    const runs = await w.connection.collection('zendesk_import_runs').countDocuments();
    const before = await messages();
    zendeskHas(screenshotComment());

    // The dry run: what would change, nothing downloaded or written.
    expect(await command('--resync', '--dry-run', '--report', 'report.json')).toBe(0);
    expect(report()).toMatchObject({ mode: 'resync', dryRun: true, complete: true, counts: { read: 1, wouldResync: 1, messages: 1, images: 1, failed: 0 } });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'would_resync', messages: 1, images: 1 }]);
    expect(zendesk.requestsTo('/attachments/token/img/')).toEqual([]);
    expect(await messages()).toEqual(before);

    // The real pass.
    expect(await command('--resync', '--report', 'report.json')).toBe(0);
    expect(report()).toMatchObject({ mode: 'resync', dryRun: false, complete: true, counts: { read: 1, resynced: 1, messages: 1, images: 1, failed: 0 }, attachmentsSkipped: [] });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'resynced', messages: 1, images: 1 }]);
    const [customer, agent] = await messages();
    const image = fromBinary(((customer?.['attachmentIds'] as unknown[] | undefined) ?? [])[0] as never);
    expect(customer).toMatchObject({ bodyFormat: 'MARKDOWN', importVersion: 2, pii: { markdown: `Me sale esto:\n\n![Captura](attachment:${image})\n\nGracias`, body: 'Me sale esto:\n\nCaptura\n\nGracias' } });
    expect(agent).toMatchObject({ importVersion: 2, pii: { body: 'We are checking it' } });
    expect(await w.connection.collection('attachments').find({ messageId: customer?._id }).toArray()).toMatchObject([{ state: 'LINKED', pii: { filename: 'image001.png' } }]);
    expect(await w.connection.collection('outbox').countDocuments({ aggregateId: { $in: [customer?._id, agent?._id] } })).toBe(0); // silent (§6)
    expect(await w.connection.collection('zendesk_import_runs').countDocuments()).toBe(runs); // never a run of the engine (§1)
    expect(output).toMatch(/zendesk_resync_finished .*resynced=1/);
    for (const secret of [REQUESTER.email, REQUESTER.name, 'Me sale esto', 'Captura', ENV.ZENDESK_API_TOKEN]) expect(output).not.toContain(secret);
    expect(JSON.stringify(report())).not.toContain(REQUESTER.email);

    // Again: every message is current, so Zendesk is not even asked for the ticket.
    const after = await messages();
    zendeskHas(screenshotComment());
    expect(await command('--resync', '--report', 'report.json')).toBe(0);
    expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'unchanged', messages: 0, images: 0 }]);
    expect(zendesk.requests).toEqual([]);
    expect(await messages()).toEqual(after);
    expect((await w.stored(ticketId))?.['messageCount']).toBe(2); // nothing else of the ticket changes
  });

  // ADR-0109: every download failed until 0.8.2 (Zendesk's CDN answered 406 to `Accept: application/json`); `--resync --files` brings those files back.
  describe('--resync --files', () => {
    const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    const INVOICE = 'https://acme.zendesk.com/attachments/token/pdf/?name=factura.pdf';
    const notAcceptable = () => new Response(null, { status: 406 });
    /** Ticket 101 whose customer attached an invoice and pasted the screenshot; `refusing`: the CDN answers 406 to both, as it did before 0.8.2. */
    const zendeskHasFiles = (refusing: boolean) => {
      zendeskHas(
        zdComment({
          id: 5001,
          author_id: 1,
          plain_body: 'Me sale esto:\n\n[image001.png]\n\nGracias',
          html_body: `<p>Me sale esto:</p><p><img src="${SCREENSHOT}" alt="Captura"></p><p>Gracias</p>`,
          created_at: '2026-09-01T10:00:00Z',
          attachments: [
            { id: 77, file_name: 'factura.pdf', content_type: 'application/pdf', size: PDF.length, content_url: INVOICE, inline: false },
            { id: 88, file_name: 'image001.png', content_type: 'image/png', size: PNG.length, content_url: SCREENSHOT, inline: true },
          ],
        }),
      );
      zendesk.on(at('/attachments/token/pdf/'), redirect('https://p13.zdusercontent.com/attachment/77/pdf')).on(at('/attachment/77/pdf', {}, 'p13.zdusercontent.com'), refusing ? notAcceptable : cdnFile(PDF, 'application/pdf'));
      if (refusing) zendesk.on(at('/attachment/88/img', {}, 'p13.zdusercontent.com'), notAcceptable);
    };
    const downloads = () => [...zendesk.requestsTo('/attachments/token/pdf/'), ...zendesk.requestsTo('/attachments/token/img/')];

    it('brings back once the files an import lost, after a dry run that downloads nothing; a re-sync without --files takes nothing', async () => {
      zendeskHasFiles(true);
      expect(await command('--start', '2026-01-01', '--state', 'state.json')).toBe(0);
      const ticket = await w.connection.collection('tickets').findOne({ externalId: 'zendesk:101' });
      const messages = () => w.connection.collection('messages').find({ ticketId: ticket?._id }).sort({ createdAt: 1 }).toArray();
      const rows = async (): Promise<Array<[string, unknown, unknown]>> =>
        (await w.connection.collection('attachments').find({ ticketId: ticket?._id }).toArray())
          .map((row): [string, unknown, unknown] => [fromBinary(row['_id'] as never), row['externalId'], row['state']])
          .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      expect(await rows()).toEqual([]);

      // Without --files the messages are current: nothing to take, and Zendesk is not even asked (ADR-0109 §4).
      zendeskHasFiles(false);
      expect(await command('--resync', '--report', 'report.json')).toBe(0);
      expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'unchanged', messages: 0, images: 0 }]);
      expect(zendesk.requests).toEqual([]);

      // The dry run: what it would add, nothing downloaded or written (§6).
      expect(await command('--resync', '--files', '--dry-run', '--report', 'report.json')).toBe(0);
      expect(report()).toMatchObject({ mode: 'resync', files: true, dryRun: true, complete: true, counts: { read: 1, wouldResync: 1, messages: 1, images: 1, files: 1, failed: 0 } });
      expect(report()['attachmentsAdded']).toEqual([{ zendeskId: '101', commentId: '5001', fileName: 'factura.pdf' }, { zendeskId: '101', commentId: '5001', fileName: 'image001.png' }]);
      expect(downloads()).toEqual([]);
      expect(await rows()).toEqual([]);

      // The real pass: both files, each row with its Zendesk id, the screenshot in place; silent.
      expect(await command('--resync', '--files', '--report', 'report.json')).toBe(0);
      expect(report()).toMatchObject({ files: true, dryRun: false, complete: true, counts: { read: 1, resynced: 1, messages: 1, images: 1, files: 1, failed: 0 }, attachmentsSkipped: [] });
      expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'resynced', messages: 1, images: 1, files: 1 }]);
      const [customer, agent] = await messages();
      const [invoice, image] = ((customer?.['attachmentIds'] as unknown[] | undefined) ?? []).map((id) => fromBinary(id as never));
      expect(customer).toMatchObject({ bodyFormat: 'MARKDOWN', importVersion: 2, pii: { markdown: `Me sale esto:\n\n![Captura](attachment:${image})\n\nGracias` } });
      expect(await rows()).toEqual([[invoice, 'zendesk:77', 'LINKED'], [image, 'zendesk:88', 'LINKED']]);
      expect(await w.connection.collection('outbox').countDocuments({ aggregateId: { $in: [customer?._id, agent?._id] } })).toBe(0);
      expect(output).toMatch(/zendesk_resync_finished .*resynced=1 .*files=1\n/);
      for (const secret of [REQUESTER.email, 'factura.pdf', 'image001.png', 'Me sale esto', ENV.ZENDESK_API_TOKEN]) expect(output).not.toContain(secret);

      // Again: nothing is missing, so nothing is downloaded and nothing changes.
      const after = await messages();
      zendeskHasFiles(false);
      expect(await command('--resync', '--files', '--report', 'report.json')).toBe(0);
      expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'unchanged', messages: 0, images: 0, files: 0 }]);
      expect(downloads()).toEqual([]);
      expect(await messages()).toEqual(after);
      expect(await rows()).toHaveLength(2);
    });
  });

  it('reports a ticket Zendesk no longer has as not found and leaves it as it is', async () => {
    const { messages } = await importedBeforeAdr0105();
    const before = await messages();
    zendesk = new FakeZendesk().on(at('/api/v2/tickets/101.json'), json({ error: 'RecordNotFound' }, 404));
    expect(await command('--resync', '--report', 'report.json')).toBe(0);
    expect(report()['tickets']).toEqual([{ zendeskId: '101', number: 'AAA-1', outcome: 'skipped', reason: 'not_found', messages: 0, images: 0 }]);
    expect(await messages()).toEqual(before);
  });

  it('answers a usage error (64) for --resync with the flags of an import pass', async () => {
    zendesk = new FakeZendesk();
    for (const extra of [['--start', '2026-01-01'], ['--state', 'state.json'], ['--created-since', '2026-01-01'], ['--include-closed']]) {
      expect(await command('--resync', ...extra)).toBe(64);
    }
    expect(await command('--files', '--start', '2026-01-01')).toBe(64); // ADR-0109: a mode of the re-sync only
    expect(zendesk.requests).toEqual([]);
  });
});
