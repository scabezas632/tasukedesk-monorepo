import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { DEFAULT_TENANT_ID } from '../src/shared/kernel/default-tenant.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../src/ticketing/application/attachment-expiry.js';
import { ZENDESK_IMPORT_CLEANUP_TASK, ZENDESK_IMPORT_SWEEP_TASK } from '../src/ticketing/application/zendesk-import-housekeeping.js';
import { DeliverReply } from '../src/ticketing/application/deliver-reply.js';
import { ImportHistoricalTicket } from '../src/ticketing/application/import-historical-ticket.js';
import { runZendeskImportCommand } from '../src/ticketing/infrastructure/import/zendesk-import.command.js';
import type { ZendeskImportCommandIo } from '../src/ticketing/infrastructure/import/zendesk-import.command.js';
import { openZendeskImportContext } from '../src/ticketing/infrastructure/import/zendesk-import.context.js';
import { ZendeskImportModule } from '../src/ticketing/infrastructure/import/zendesk-import.module.js';
import type { ZendeskImportServices } from '../src/ticketing/infrastructure/import/zendesk-import.module.js';
import { AGENT, BRAND_ID, FakeZendesk, REQUESTER, at, cdnFile, commentsPage, incrementalPage, json, notificationsPage, redirect, zdComment, zdTicket } from '../src/ticketing/infrastructure/import/zendesk/__tests__/fake-zendesk.js';
import { ZENDESK_IMPORT_SERVICES } from '../src/ticketing/ticketing.tokens.js';
import { uriFor } from './support/app.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const SUPPORT = 'soporte@acme.example.com';
const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const ENV = { ZENDESK_SUBDOMAIN: 'acme', ZENDESK_EMAIL: 'admin@acme.example', ZENDESK_API_TOKEN: 'secret-token-123', ZENDESK_REQUESTS_PER_MINUTE: '2500' };
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * `import zendesk` through the real application (ADR-0078, ADR-0079 §4: a stored run of the engine driven in the foreground): the first pass, a second one,
 * a dry run, a refusal while a run is in progress and a reply by e-mail, against fakes of Zendesk and Gmail.
 */
describe('import zendesk through the app', () => {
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
    zendesk = new FakeZendesk();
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
    fetchImpl: zendesk.fetch,
    sleep: () => Promise.resolve(),
    open: () => Promise.resolve({ services: w.app.app.get<ZendeskImportServices>(ZENDESK_IMPORT_SERVICES, { strict: false }), close: () => Promise.resolve() }),
  });
  const run = (...args: string[]) => runZendeskImportCommand(['zendesk', '--organization', 'default', '--mapping', 'mapping.json', '--state', 'state.json', '--report', 'report.json', ...args], io());
  const report = () => JSON.parse(files.get('report.json') ?? '{}') as Record<string, unknown>;

  /** Zendesk ticket 101, open, without a group: a customer's question with a screenshot, the agent's public answer (sent as two e-mails) and an internal note. */
  const comments = [
    zdComment({ id: 5001, author_id: 1, plain_body: 'My invoice is wrong', created_at: '2026-09-01T10:00:00Z', attachments: [{ id: 77, file_name: 'invoice.png', content_type: 'image/png', size: PNG.length, content_url: 'https://acme.zendesk.com/attachments/token/abc/?name=invoice.png' }] }),
    zdComment({ id: 5002, author_id: 2, plain_body: 'We are checking it', created_at: '2026-09-01T11:00:00Z' }),
    zdComment({ id: 5003, author_id: 2, public: false, plain_body: 'Billing bug, see JIRA-1', created_at: '2026-09-01T12:00:00Z' }),
  ];
  const zendeskHas = (ticketComments: unknown[], page: { cursor: string; from?: Record<string, string> } = { cursor: 'c1' }, ticket = zdTicket({ id: 101, group_id: null, updated_at: '2026-09-01T12:00:00Z' })) => {
    zendesk
      .on(at(INCREMENTAL, page.from ?? {}), json(incrementalPage([ticket], page.cursor, true)))
      .on(at(`/api/v2/tickets/${String(ticket['id'])}.json`), json({ ticket })) // the engine asks again for each ticket it imports (ADR-0079 §4)
      .on(at(`/api/v2/tickets/${String(ticket['id'])}/comments.json`, { include_inline_images: 'true' }), json(commentsPage(ticketComments))) // with the inline images (ADR-0105 §3)
      .on(at('/api/v2/email_notifications.json'), json(notificationsPage([{ message_id: '<zd-5002-a@acme.zendesk.com>', comment_id: 5002 }, { message_id: '<zd-5002-b@acme.zendesk.com>', comment_id: 5002 }])))
      .on(at(`/api/v2/tickets/${String(ticket['id'])}/side_conversations.json`), json({ side_conversations: [{}] }))
      .on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }))
      .on(at('/attachments/token/abc/'), redirect('https://p13.zdusercontent.com/attachment/77/abc')) // a file's content_url answers from the CDN, as Zendesk's does
      .on(at('/attachment/77/abc', {}, 'p13.zdusercontent.com'), cdnFile(PNG));
  };
  const firstPass = async (): Promise<string> => {
    zendeskHas(comments);
    expect(await run('--start', '2026-01-01')).toBe(0);
    const ticket = await w.connection.collection('tickets').findOne({ externalId: 'zendesk:101' });
    return fromBinary(ticket?._id as never);
  };

  it('imports an open ticket with its history and nothing a customer channel would do, then a second pass adds only the new comment', async () => {
    const ticketId = await firstPass();
    const ticket = await w.stored(ticketId);
    expect(ticket).toMatchObject({ number: 'AAA-1', importedFrom: 'ZENDESK', source: 'EMAIL', firstResponseAt: null });
    expect(fromBinary(ticket?.['ownerTeamId'] as never)).toBe(w.helpDeskA); // no group: the product's help desk (ADR-0025)
    const thread = await w.connection.collection('messages').find({ ticketId: ticket?._id }).sort({ createdAt: 1 }).toArray();
    expect(thread.map((message): unknown[] => [message['externalId'], message['visibility'], message['knownMessageIds'] ?? null, ((message['attachmentIds'] as unknown[] | undefined) ?? []).length])).toEqual([
      ['zendesk:5001', 'PUBLIC', null, 1],
      ['zendesk:5002', 'PUBLIC', ['zd-5002-a@acme.zendesk.com', 'zd-5002-b@acme.zendesk.com'], 0],
      ['zendesk:5003', 'INTERNAL', null, 0],
    ]);

    // Nothing a customer channel does: no acknowledgement, no SLA, no notification, no e-mail; only the imported event and the files' expiry.
    await w.dispatcher.drain();
    expect(await w.connection.collection('outbox').distinct('type', { aggregateId: ticket?._id })).toEqual(['ticketing.ticket-imported']);
    expect(await w.connection.collection('outbox').countDocuments({ aggregateId: { $in: thread.map((message) => message._id) } })).toBe(0); // imported messages record nothing
    // The mailbox's own polling aside: the files' expiry and the import's housekeeping (the sweep of abandoned runs, the cleanup of old items).
    expect(await w.connection.collection('scheduled_tasks').distinct('type', { type: { $ne: 'email.poll-mailbox' } })).toEqual([EXPIRE_ATTACHMENTS_TASK, ZENDESK_IMPORT_CLEANUP_TASK, ZENDESK_IMPORT_SWEEP_TASK]);
    expect(ticket?.['sla'] ?? null).toBeNull();
    expect(await w.connection.collection('email_sent_replies').countDocuments()).toBe(0);
    expect(google.sent(SUPPORT)).toEqual([]);
    expect((await w.as(w.http.get('/v1/me/notifications'), w.agent(w.ada)).expect(200)).body).toMatchObject({ items: [] });

    expect(report()).toMatchObject({ complete: true, cursor: 'c1', cursorSaved: true, counts: { read: 1, imported: 1 }, sideConversations: { tickets: 1, total: 1 } });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'imported', number: 'AAA-1', comments: 3, sideConversations: 1 }]);
    for (const secret of [REQUESTER.email, REQUESTER.name, 'My invoice is wrong', 'Cannot log in', ENV.ZENDESK_API_TOKEN]) expect(output + (files.get('report.json') ?? '')).not.toContain(secret);

    // Second pass: Zendesk hands the ticket out again from the saved cursor, with one comment more.
    zendesk = new FakeZendesk();
    zendeskHas([...comments, zdComment({ id: 5004, author_id: 1, plain_body: 'Any news?', created_at: '2026-09-02T09:00:00Z' })], { cursor: 'c2', from: { cursor: 'c1' } }, zdTicket({ id: 101, group_id: null, updated_at: '2026-09-02T09:00:00Z' }));
    expect(await run()).toBe(0);
    expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'updated', number: 'AAA-1', comments: 1, sideConversations: 1 }]);
    expect(await w.connection.collection('messages').distinct('externalId', { ticketId: ticket?._id })).toEqual(['zendesk:5001', 'zendesk:5002', 'zendesk:5003', 'zendesk:5004']);
    expect(await w.connection.collection('tickets').countDocuments()).toBe(1);
    expect(JSON.parse(files.get('state.json') ?? '{}')).toMatchObject({ cursor: 'c2' });
    expect(zendesk.requestsTo('/attachments/token/abc/')).toEqual([]); // a new pass never downloads a file again
  });

  // ADR-0105 §4: a screenshot pasted in the customer's e-mail is shown where it was, as a MARKDOWN message that references the imported file.
  it('keeps an inline image of a comment where it stood in the text, and its text as the customer wrote it', async () => {
    const src = 'https://acme.zendesk.com/attachments/token/abc/?name=image001.png';
    zendeskHas([
      zdComment({
        id: 5001,
        author_id: 1,
        plain_body: 'Me sale *esto*:\n\n[image001.png]\n\nGracias',
        html_body: `<p>Me sale *esto*:</p><p><img src="${src}" alt="Captura del error"></p><p><img src="https://tracker.example/pixel.gif">Gracias</p>`,
        created_at: '2026-09-01T10:00:00Z',
        attachments: [{ id: 78, file_name: 'image001.png', content_type: 'image/png', size: PNG.length, content_url: src, inline: true }],
      }),
    ]);
    expect(await run('--start', '2026-01-01')).toBe(0);

    const ticket = await w.connection.collection('tickets').findOne({ externalId: 'zendesk:101' });
    const [message] = await w.connection.collection('messages').find({ ticketId: ticket?._id }).toArray();
    const fileId = fromBinary(((message?.['attachmentIds'] as unknown[] | undefined) ?? [])[0] as never);
    expect(message?.['bodyFormat']).toBe('MARKDOWN');
    expect(message?.['pii']).toMatchObject({ markdown: `Me sale \\*esto\\*:\n\n![Captura del error](attachment:${fileId})\n\nGracias`, body: 'Me sale *esto*:\n\nCaptura del error\n\nGracias' });
    expect(zendesk.requests.filter((request) => request.url.hostname === 'tracker.example')).toEqual([]); // an <img> that matches no file is never fetched
  });

  // ADR-0108 §5: a link of html_body is stored as a mark over the text of a PLAIN comment, which keeps the address after the link's text.
  it('stores the link marks of a comment whose text comes from html_body', async () => {
    zendeskHas([zdComment({ id: 5001, author_id: 1, plain_body: '', html_body: '<p>Lee <a href="https://a.example/guia">la guía</a></p>', created_at: '2026-09-01T10:00:00Z' })]);
    expect(await run('--start', '2026-01-01')).toBe(0);

    const ticket = await w.connection.collection('tickets').findOne({ externalId: 'zendesk:101' });
    const [message] = await w.connection.collection('messages').find({ ticketId: ticket?._id }).toArray();
    expect(message?.['bodyFormat']).toBe('PLAIN');
    expect(message?.['pii']).toMatchObject({ body: 'Lee la guía [https://a.example/guia]', links: [{ start: 4, length: 7, hiddenStart: 11, hiddenLength: 25, href: 'https://a.example/guia' }] });
  });

  // ADR-0078 §1, §10: the cutover pass, without --include-closed, still brings the solution of a ticket an earlier pass imported.
  it('moves an imported ticket to the SOLVED category when it is solved in Zendesk before the next pass, and leaves out a solved one never imported', async () => {
    const ticketId = await firstPass();
    zendesk = new FakeZendesk();
    const solvedComments = [...comments, zdComment({ id: 5004, author_id: 2, plain_body: 'Fixed in the next invoice', created_at: '2026-09-02T09:00:00Z' })];
    zendeskHas(solvedComments, { cursor: 'c2', from: { cursor: 'c1' } }, zdTicket({ id: 101, group_id: null, status: 'solved', updated_at: '2026-09-02T10:00:00Z' }));
    zendesk.on(at(INCREMENTAL, { cursor: 'c1' }), json(incrementalPage([zdTicket({ id: 101, group_id: null, status: 'solved', updated_at: '2026-09-02T10:00:00Z' }), zdTicket({ id: 102, group_id: null, status: 'solved' })], 'c2', true)));

    expect(await run('--dry-run')).toBe(0);
    expect(report()['tickets']).toEqual([
      { zendeskId: '101', outcome: 'would_update', number: 'AAA-1', comments: 1, sideConversations: 1 },
      { zendeskId: '102', outcome: 'left_out', reason: 'not_open' },
    ]);
    expect(await run()).toBe(0);
    expect(report()['tickets']).toEqual([
      { zendeskId: '101', outcome: 'updated', number: 'AAA-1', comments: 1, sideConversations: 1 },
      { zendeskId: '102', outcome: 'left_out', reason: 'not_open' },
    ]);
    expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT', statusCategory: 'SOLVED', messageCount: 4 });
    expect(await w.connection.collection('messages').distinct('externalId', { ticketId: (await w.stored(ticketId))?._id })).toContain('zendesk:5004');
    expect(await w.connection.collection('tickets').countDocuments()).toBe(1);
    expect(zendesk.requestsTo('/api/v2/tickets/102/comments.json')).toEqual([]); // never imported: not read at all
  });

  it('writes no ticket, message or file in a dry run, only the run and its items, and reports what would be imported', async () => {
    const RUN_RECORDS = ['zendesk_import_runs', 'zendesk_import_items']; // the stored run and its report lines
    const counts = async (): Promise<Record<string, number>> => {
      const listed: Array<{ name: string }> = (await w.connection.db?.listCollections().toArray()) ?? [];
      const names = listed.map((collection) => collection.name).filter((name) => !RUN_RECORDS.includes(name));
      // The outbox holds the run's own started/finished events, and the scheduler the import's own housekeeping: everything else must stay as it was.
      const filterOf = (name: string) =>
        name === 'outbox' ? { aggregateType: { $ne: 'ZendeskImportRun' } } : name === 'scheduled_tasks' ? { type: { $nin: [ZENDESK_IMPORT_SWEEP_TASK, ZENDESK_IMPORT_CLEANUP_TASK] } } : {};
      return Object.fromEntries(await Promise.all(names.sort().map(async (name) => [name, await w.connection.collection(name).countDocuments(filterOf(name))] as const)));
    };
    zendeskHas(comments);
    const before = await counts();
    expect(await run('--start', '2026-01-01', '--dry-run')).toBe(0);
    expect(await counts()).toEqual(before);
    expect(files.has('state.json')).toBe(false);
    expect(zendesk.requestsTo('/attachments/token/abc/')).toEqual([]);
    expect(report()).toMatchObject({ dryRun: true, cursorSaved: false, counts: { wouldImport: 1, imported: 0 } });
    expect(report()['tickets']).toEqual([{ zendeskId: '101', outcome: 'would_import', comments: 3, sideConversations: 1 }]);
    expect(await w.connection.collection('zendesk_import_runs').find().project({ _id: 0, state: 1, dryRun: 1 }).toArray()).toEqual([{ state: 'COMPLETED', dryRun: true }]);
  });

  it('resumes the second pass from the state file the first saved, each pass a stored run the panel can list', async () => {
    await firstPass();
    zendesk = new FakeZendesk();
    zendeskHas([...comments, zdComment({ id: 5004, author_id: 1, plain_body: 'Any news?', created_at: '2026-09-02T09:00:00Z' })], { cursor: 'c2', from: { cursor: 'c1' } }, zdTicket({ id: 101, group_id: null, updated_at: '2026-09-02T09:00:00Z' }));

    expect(await run()).toBe(0);
    expect(zendesk.requestsTo(INCREMENTAL).map((request) => [request.url.searchParams.get('cursor'), request.url.searchParams.has('start_time')])).toEqual([['c1', false]]);
    expect(report()).toMatchObject({ state: 'COMPLETED', start: { from: 'cursor' }, cursor: 'c2', cursorSaved: true, counts: { read: 1, updated: 1 } });
    expect(JSON.parse(files.get('state.json') ?? '{}')).toMatchObject({ cursor: 'c2' });
    const stored = await w.connection.collection('zendesk_import_runs').find().sort({ queuedAt: 1 }).toArray();
    expect(stored.map((each): unknown[] => [each['state'], (each['start'] as { kind: string }).kind, each['cursor']])).toEqual([
      ['COMPLETED', 'START_TIME', 'c1'],
      ['COMPLETED', 'CURSOR', 'c2'],
    ]);
    expect(fromBinary(stored[1]?.['_id'] as never)).toBe(report()['runId']);
    expect(await w.connection.collection('zendesk_import_items').countDocuments()).toBe(2); // one per run and Zendesk ticket
  });

  it('refuses to start while the organization has a run in progress, answering 1 and reading nothing from Zendesk', async () => {
    const services = w.app.app.get<ZendeskImportServices>(ZENDESK_IMPORT_SERVICES, { strict: false });
    const tenantId = (await services.organizationOf('default')) as NonNullable<Awaited<ReturnType<ZendeskImportServices['organizationOf']>>>;
    const queued = await services.inOrganization(tenantId, () =>
      services.queueRun.execute({ actor: { type: 'SYSTEM', tenantId, reason: 'import' }, dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'c0' }, correlationId: 'panel' }),
    );
    expect(queued.isOk()).toBe(true);
    zendeskHas(comments);

    expect(await run('--start', '2026-01-01')).toBe(1);
    expect(output).toContain('the organization already has a Zendesk import run in progress');
    expect(zendesk.requests).toEqual([]);
    expect(files.has('report.json')).toBe(false);
    expect(await w.connection.collection('tickets').countDocuments({ externalId: 'zendesk:101' })).toBe(0);
  });

  it('lets the help desk answer the imported ticket by e-mail, answering the Zendesk notifications in In-Reply-To and References', async () => {
    const ticketId = await firstPass();
    const sent = await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'Fixed, sorry for the trouble' }).expect(201);
    w.clock.advance({ seconds: 11 }); // past the undo window
    expect(await w.app.get(DeliverReply).execute({ tenantId: TEST_TENANT_ID, messageId: (sent.body as { id: string }).id, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    const parsed = await PostalMime.parse(google.sent(SUPPORT)[0]?.raw ?? '');
    expect(parsed).toMatchObject({ from: { address: SUPPORT }, to: [{ address: REQUESTER.email }], inReplyTo: '<zd-5002-b@acme.zendesk.com>' });
    expect(parsed.references).toBe('<zd-5002-a@acme.zendesk.com> <zd-5002-b@acme.zendesk.com>');
  });
});

/** The command's own application context (`node dist/main.js import zendesk`): it boots over the API's environment and finds the organization. */
describe('import zendesk: the command\'s application context', () => {
  it('boots without the HTTP side, finds the organization by slug or id and builds the use case', async () => {
    const saved = { uri: process.env['MONGODB_URI'], scheduler: process.env['SCHEDULER_ENABLED'] };
    process.env['MONGODB_URI'] = uriFor(`t_zendesk_${randomBytes(6).toString('hex')}`);
    const context = await openZendeskImportContext();
    try {
      expect(process.env['SCHEDULER_ENABLED']).toBe('false');
      expect(await context.services.organizationOf('default')).toBe(DEFAULT_TENANT_ID);
      expect(await context.services.organizationOf(DEFAULT_TENANT_ID.toUpperCase())).toBe(DEFAULT_TENANT_ID);
      expect(await context.services.organizationOf('nobody')).toBeUndefined();
      expect(context.services.importerFor({ open: () => Promise.reject(new Error('unused')) })).toBeInstanceOf(ImportHistoricalTicket);
    } finally {
      await context.close();
      process.env['MONGODB_URI'] = saved.uri;
      if (saved.scheduler === undefined) delete process.env['SCHEDULER_ENABLED'];
      else process.env['SCHEDULER_ENABLED'] = saved.scheduler;
    }
  });
});
