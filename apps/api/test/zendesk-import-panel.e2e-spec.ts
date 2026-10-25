import { randomBytes } from 'node:crypto';
import {
  currentZendeskImportRunSchema,
  problemDetailsSchema,
  startedZendeskImportRunSchema,
  zendeskImportItemListSchema,
  zendeskImportRunListSchema,
  zendeskImportRunSchema,
  zendeskImportSetupSchema,
  zendeskImportSetupStatusSchema,
  zendeskImportTargetsSchema,
  zendeskMappingSchema,
} from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { ZendeskImportModule } from '../src/ticketing/infrastructure/import/zendesk-import.module.js';
import { AGENT, BRAND_ID, FakeZendesk, REQUESTER, at, commentsPage, incrementalPage, json, notificationsPage, zdComment, zdTicket } from '../src/ticketing/infrastructure/import/zendesk/__tests__/fake-zendesk.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';

const SUPPORT = 'soporte@acme.example.com';
const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const TOKEN = 'zd-panel-secret-token';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * The Zendesk import from the panel through the real application (ADR-0079): the organization administrator connects Zendesk (a fake), saves the mapping
 * checked against Tasuke, moves it to and from the command's file, and runs the import in the background.
 */
describe('the Zendesk import from the panel: /v1/imports/zendesk', () => {
  let zendesk = new FakeZendesk();
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
    imports: [ZendeskImportModule],
    zendeskFetch: (input, init) => zendesk.fetch(input, init),
  });
  const { w } = world;
  const mapping = () => ({ brands: { [String(BRAND_ID)]: { productId: w.productA, mailboxAddress: SUPPORT } }, groups: { '3701': w.helpDeskA } });

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    const names = ['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'attachments', 'scheduled_tasks', 'ticket_activity'];
    await Promise.all([...names, 'zendesk_import_runs', 'zendesk_import_items', 'zendesk_import_connections', 'zendesk_import_setups'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    zendesk = new FakeZendesk();
    zendesk.on(at('/api/v2/users/me.json'), json({ user: { id: 1, role: 'admin' } }));
    await connectMailbox(w, await world.productAdminOf(w.productA), google, SUPPORT, w.productA);
    await w.as(w.http.put('/v1/imports/zendesk/connection'), world.owner).send({ subdomain: 'acme', email: 'admin@acme.example', apiToken: TOKEN }).expect(200);
  });

  describe('the setup (ADR-0079 §3)', () => {
    it('saves a mapping Tasuke accepts, reads it back, exports it as the command\'s file and imports that file again', async () => {
      expect(zendeskImportSetupStatusSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup'), world.owner).expect(200)).body)).toEqual({ setup: null });

      const saved = zendeskImportSetupSchema.parse((await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: mapping() }).expect(200)).body);
      expect(saved).toMatchObject({ mapping: { ...mapping(), customStatuses: {}, priorities: {} }, finishedAt: null, complete: true });
      expect(zendeskImportSetupStatusSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup'), world.owner).expect(200)).body)).toEqual({ setup: saved });

      const exported = await w.as(w.http.get('/v1/imports/zendesk/setup/export'), world.owner).expect(200);
      expect(exported.headers['content-disposition']).toBe('attachment; filename="zendesk-mapping.json"');
      expect(exported.headers['cache-control']).toBe('no-store');
      expect(zendeskMappingSchema.parse(exported.body)).toEqual(mapping());

      w.clock.advance({ seconds: 1 }); // the two changes at distinct instants: their order below never rests on a tie
      const imported = zendeskImportSetupSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/setup/import'), world.owner).send({ brands: mapping().brands }).expect(200)).body);
      expect(imported.mapping.groups).toEqual({});
      const events = await w.connection.collection('outbox').find({ type: 'ticketing.zendesk-import-setup-changed' }).sort({ occurredAt: 1 }).toArray();
      expect(events.map((event) => (event['payload'] as { source: string }).source)).toEqual(['EDITOR', 'FILE']);
      expect(JSON.stringify(events)).not.toContain(SUPPORT);
    });

    it('refuses a mailbox that is not connected to the product with the section and a reason, and a file in another format', async () => {
      const refused = await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: { brands: { '1': { productId: w.productA, mailboxAddress: 'other@acme.example.com' } } } }).expect(422);
      expect(problemDetailsSchema.parse(refused.body)).toMatchObject({ code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'MAILBOX_NOT_CONNECTED' });
      expect(JSON.stringify(refused.body)).not.toContain('other@acme.example.com');

      const malformed = await w.as(w.http.post('/v1/imports/zendesk/setup/import'), world.owner).send({ brand: {} }).expect(422);
      expect(problemDetailsSchema.parse(malformed.body).code).toBe('VALIDATION_FAILED');
      expect(problemDetailsSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup/export'), world.owner).expect(409)).body).code).toBe('ZENDESK_IMPORT_SETUP_INCOMPLETE');
    });

    // P5 review: the organization administrator (no role in any product: ADR-0038 refuses them the product reads) maps to the products' teams and statuses.
    it('answers the targets of the mapping to the organization administrator without a role in any product', async () => {
      const targets = zendeskImportTargetsSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/targets'), world.owner).expect(200)).body);

      const productA = targets.products.find((product) => product.id === w.productA);
      expect(productA?.mailboxes).toEqual([{ address: SUPPORT }]);
      expect(productA?.teams.map((team) => team.id)).toContain(w.helpDeskA);
      expect(productA?.statuses.length).toBeGreaterThan(0);
      expect(productA?.statuses.every((status) => ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'].includes(status.category))).toBe(true);
      expect(targets.products.map((product) => product.name)).toEqual([...targets.products.map((product) => product.name)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    });

    it('refuses to change a finished migration from the editor or a file (409), and still reads it back', async () => {
      await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: mapping() }).expect(200);
      await w.as(w.http.post('/v1/imports/zendesk/finish'), world.owner).expect(204);

      const edited = await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: mapping() }).expect(409);
      const filed = await w.as(w.http.post('/v1/imports/zendesk/setup/import'), world.owner).send(mapping()).expect(409);

      expect([problemDetailsSchema.parse(edited.body).code, problemDetailsSchema.parse(filed.body).code]).toEqual(['ZENDESK_IMPORT_FINISHED', 'ZENDESK_IMPORT_FINISHED']);
      const read = zendeskImportSetupStatusSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup'), world.owner).expect(200)).body).setup;
      expect(read).toMatchObject({ mapping: { brands: mapping().brands, groups: mapping().groups }, complete: true });
      expect(read?.finishedAt).not.toBeNull();
    });

    it.each([
      ['get', '/v1/imports/zendesk/setup'],
      ['put', '/v1/imports/zendesk/setup'],
      ['post', '/v1/imports/zendesk/setup/import'],
      ['get', '/v1/imports/zendesk/setup/export'],
      ['get', '/v1/imports/zendesk/targets'],
    ] as const)('answers 403 to a product administrator: %s %s', async (method, path) => {
      const body = method === 'put' ? { mapping: mapping() } : mapping();
      const res = await w.as(w.http[method](path), await world.productAdminOf(w.productA)).send(method === 'get' ? undefined : body).expect(403);
      expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    });
  });

  describe('the runs (ADR-0079 §4-7)', () => {
    const runner = (): ScheduledTaskRunner => w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    /** Zendesk with ticket 101 (open, one public comment) and 102 (deleted), from the beginning or from a cursor. */
    const zendeskHas = (page: { readonly cursor: string; readonly from?: Record<string, string> }, comments = [zdComment({ id: 5001, author_id: 1, plain_body: 'My invoice is wrong', created_at: '2026-09-01T10:00:00Z' })]) => {
      const ticket = zdTicket({ id: 101, group_id: null, updated_at: '2026-09-01T12:00:00Z' });
      zendesk
        .on(at(INCREMENTAL, page.from ?? {}), json(incrementalPage([ticket, zdTicket({ id: 102, status: 'deleted' })], page.cursor, true)))
        .on(at('/api/v2/tickets/101.json'), json({ ticket }))
        .on(at('/api/v2/tickets/101/comments.json'), json(commentsPage(comments)))
        .on(at('/api/v2/email_notifications.json'), json(notificationsPage([])))
        .on(at('/api/v2/tickets/101/side_conversations.json'), json({ side_conversations: [] }))
        .on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }));
    };
    /** Lets the scheduler run the batches until the run finishes (each batch reschedules the next one at once). */
    const advance = async (): Promise<void> => {
      for (let i = 0; i < 20 && (await runner().runDue()) > 0; i += 1);
    };
    const current = async () => currentZendeskImportRunSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/runs/current'), world.owner).expect(200)).body).run;

    beforeEach(async () => {
      await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: { brands: mapping().brands } }).expect(200);
    });

    it('previews in the background, lists the items and downloads the report; then imports, resumes from the cursor and finishes the migration', async () => {
      zendeskHas({ cursor: 'c1' });
      const preview = startedZendeskImportRunSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: true }).expect(201)).body);
      expect(preview).toMatchObject({ run: { state: 'QUEUED', dryRun: true, includeClosed: false, start: { kind: 'START_TIME', startTime: '1970-01-01T00:00:00.000Z' }, startedBy: { kind: 'AGENT' } }, resumedFromRunId: null });
      expect(preview.run).toMatchObject({ queuedAt: w.clock.now().toISOString(), lastProgressAt: w.clock.now().toISOString(), startedAt: null, finishedAt: null, failureReason: null, cancelRequested: false });
      expect((await current())?.id).toBe(preview.run.id);
      expect(problemDetailsSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: false }).expect(409)).body).code).toBe('ZENDESK_IMPORT_RUN_ALREADY_ACTIVE');

      await advance();

      const previewed = zendeskImportRunSchema.parse((await w.as(w.http.get(`/v1/imports/zendesk/runs/${preview.run.id}`), world.owner).expect(200)).body);
      expect(previewed).toMatchObject({ state: 'COMPLETED', counters: { collected: 2, wouldImport: 1, leftOut: { deleted: 1 } } });
      expect(await w.connection.collection('tickets').countDocuments({ externalId: 'zendesk:101' })).toBe(0);
      const listed = zendeskImportItemListSchema.parse((await w.as(w.http.get(`/v1/imports/zendesk/runs/${preview.run.id}/items?outcome=would_import`), world.owner).expect(200)).body);
      expect(listed).toEqual({ items: [{ zendeskId: '101', outcome: 'would_import', comments: 1, attachmentsSkipped: [] }], nextCursor: null });
      const items = (query: string) => w.as(w.http.get(`/v1/imports/zendesk/runs/${preview.run.id}/items${query}`), world.owner);
      const first = zendeskImportItemListSchema.parse((await items('?limit=1').expect(200)).body);
      expect(first.items.map((item) => item.zendeskId)).toEqual(['101']);
      expect(first.nextCursor).not.toBeNull();
      expect(zendeskImportItemListSchema.parse((await items(`?limit=1&cursor=${first.nextCursor ?? ''}`).expect(200)).body)).toEqual({ items: [{ zendeskId: '102', outcome: 'left_out', reason: 'deleted', attachmentsSkipped: [] }], nextCursor: null });
      expect(zendeskImportItemListSchema.parse((await items('?outcome=left_out&reason=deleted').expect(200)).body).items.map((item) => item.zendeskId)).toEqual(['102']);
      expect(zendeskImportItemListSchema.parse((await items('?reason=unmapped_brand').expect(200)).body).items).toEqual([]);
      expect(problemDetailsSchema.parse((await items('?outcome=exploded').expect(422)).body).code).toBe('VALIDATION_FAILED');
      expect(problemDetailsSchema.parse((await items('?cursor=bm90LWEtY3Vyc29y').expect(422)).body)).toMatchObject({ code: 'INVALID_LIST_QUERY', field: 'cursor' });

      const json = await w.as(w.http.get(`/v1/imports/zendesk/runs/${preview.run.id}/report`), world.owner).expect(200);
      expect(json.headers['cache-control']).toBe('no-store');
      expect(json.headers['content-disposition']).toBe(`attachment; filename="zendesk-import-${preview.run.id}.json"`);
      expect(JSON.parse(json.text)).toMatchObject({ runId: preview.run.id, state: 'COMPLETED', dryRun: true, complete: true, counts: { read: 2, wouldImport: 1 }, tickets: [{ zendeskId: '101', outcome: 'would_import' }, { zendeskId: '102', outcome: 'left_out', reason: 'deleted' }] });
      const csv = await w.as(w.http.get(`/v1/imports/zendesk/runs/${preview.run.id}/report?format=csv`), world.owner).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text.split('\r\n')[0]).toBe('zendeskId,number,outcome,reason,field,comments,commentId,fileName');
      for (const secret of [REQUESTER.email, REQUESTER.name, 'My invoice is wrong', TOKEN]) expect(json.text + csv.text + JSON.stringify(listed)).not.toContain(secret);

      // The import, then the cutover pass from the saved cursor of the complete import (ADR-0079 §6).
      const imported = startedZendeskImportRunSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: false }).expect(201)).body);
      expect(imported.resumedFromRunId).toBeNull();
      await advance();
      expect((await current())).toMatchObject({ id: imported.run.id, state: 'COMPLETED', counters: { imported: 1 } });
      expect(await w.connection.collection('tickets').countDocuments({ externalId: 'zendesk:101' })).toBe(1);

      zendesk = new FakeZendesk();
      zendeskHas({ cursor: 'c2', from: { cursor: 'c1' } }, [zdComment({ id: 5001, author_id: 1, plain_body: 'My invoice is wrong', created_at: '2026-09-01T10:00:00Z' }), zdComment({ id: 5002, author_id: 1, plain_body: 'Any news?', created_at: '2026-09-02T10:00:00Z' })]);
      const cutover = startedZendeskImportRunSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: false }).expect(201)).body);
      expect(cutover).toMatchObject({ run: { start: { kind: 'CURSOR' } }, resumedFromRunId: imported.run.id });
      const raw = (await w.as(w.http.get('/v1/imports/zendesk/runs/current'), world.owner).expect(200)).body as { run: { start: unknown } };
      expect(raw.run.start).toEqual({ kind: 'CURSOR' }); // the saved cursor never leaves the server
      expect(JSON.stringify(raw)).not.toContain('c1');
      await advance();
      expect((await current())).toMatchObject({ id: cutover.run.id, state: 'COMPLETED', counters: { updated: 1 } });
      const runs = zendeskImportRunListSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/runs?limit=2'), world.owner).expect(200)).body);
      expect(runs.items.map((run) => run.id)).toEqual([cutover.run.id, imported.run.id]);
      expect(runs.nextCursor).not.toBeNull();

      await w.as(w.http.post('/v1/imports/zendesk/finish'), world.owner).expect(204);
      expect((await w.connection.collection('zendesk_import_connections').findOne({}))?.['token']).toBeNull();
      expect(zendeskImportSetupStatusSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup'), world.owner).expect(200)).body).setup?.finishedAt).not.toBeNull();
      expect(problemDetailsSchema.parse((await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: mapping() }).expect(409)).body).code).toBe('ZENDESK_IMPORT_FINISHED');
      expect(await w.connection.collection('outbox').countDocuments({ type: 'ticketing.zendesk-import-finished' })).toBe(1);
    });

    // ADR-0079 «Actualización (2026-10-25)»: a first import from a creation date, the cutover pass with the same cutoff, and the refusals.
    it('imports the tickets created since a cutoff, counts the older ones with no item, and keeps the cutoff on the cutover pass', async () => {
      const cutoff = '2026-08-01T00:00:00.000Z';
      const startTime = String(Date.parse(cutoff) / 1000);
      const ticket = zdTicket({ id: 101, group_id: null, created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-01T12:00:00Z' });
      zendesk
        .on(at(INCREMENTAL, { start_time: startTime }), json(incrementalPage([ticket, zdTicket({ id: 103, created_at: '2026-01-01T10:00:00Z' }), zdTicket({ id: 104, brand_id: 999 })], 'c1', true)))
        .on(at('/api/v2/tickets/101.json'), json({ ticket }))
        .on(at('/api/v2/tickets/101/comments.json'), json(commentsPage([zdComment({ id: 5001, author_id: 1, created_at: '2026-09-01T10:00:00Z' })])))
        .on(at('/api/v2/email_notifications.json'), json(notificationsPage([])))
        .on(at('/api/v2/tickets/101/side_conversations.json'), json({ side_conversations: [] }))
        .on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }));
      const start = (body: Record<string, unknown>) => w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send(body);

      expect(problemDetailsSchema.parse((await start({ dryRun: false, createdSince: '2026-08-01' }).expect(422)).body).code).toBe('VALIDATION_FAILED');
      const future = new Date(w.clock.now().getTime() + 86_400_000).toISOString();
      expect(problemDetailsSchema.parse((await start({ dryRun: false, createdSince: future }).expect(422)).body)).toMatchObject({ code: 'INVALID_ZENDESK_IMPORT_RUN', field: 'createdSince', reason: 'IN_THE_FUTURE' });

      const first = startedZendeskImportRunSchema.parse((await start({ dryRun: false, createdSince: cutoff }).expect(201)).body);
      expect(first.run).toMatchObject({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
      await advance();
      expect(await current()).toMatchObject({ id: first.run.id, state: 'COMPLETED', createdSince: cutoff, counters: { collected: 3, imported: 1, leftOut: { created_before_start: 1, unmapped_brand: 1 } } });
      const listed = zendeskImportItemListSchema.parse((await w.as(w.http.get(`/v1/imports/zendesk/runs/${first.run.id}/items`), world.owner).expect(200)).body);
      expect(listed.items.map((item) => item.zendeskId)).toEqual(['101']);

      expect(problemDetailsSchema.parse((await start({ dryRun: false, createdSince: '2026-07-01T00:00:00.000Z' }).expect(422)).body)).toMatchObject({ code: 'INVALID_ZENDESK_IMPORT_RUN', field: 'createdSince', reason: 'DIFFERS_FROM_RESUMED_RUN' });
      zendesk = new FakeZendesk();
      zendesk.on(at(INCREMENTAL, { cursor: 'c1' }), json(incrementalPage([], 'c2', true)));
      const cutover = startedZendeskImportRunSchema.parse((await start({ dryRun: false }).expect(201)).body);
      expect(cutover).toMatchObject({ run: { start: { kind: 'CURSOR' }, createdSince: cutoff }, resumedFromRunId: first.run.id });
    });

    it('cancels an active run (the next batch closes it), and refuses to finish while one is active', async () => {
      zendeskHas({ cursor: 'c1' });
      const { run } = startedZendeskImportRunSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: false, includeClosed: true }).expect(201)).body);
      expect(run.includeClosed).toBe(true);
      expect(problemDetailsSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/finish'), world.owner).expect(409)).body).code).toBe('ZENDESK_IMPORT_RUN_ALREADY_ACTIVE');

      expect(zendeskImportRunSchema.parse((await w.as(w.http.post(`/v1/imports/zendesk/runs/${run.id}/cancel`), world.owner).expect(200)).body).cancelRequested).toBe(true);
      await advance();

      expect(await current()).toMatchObject({ id: run.id, state: 'CANCELLED' });
      expect(problemDetailsSchema.parse((await w.as(w.http.post(`/v1/imports/zendesk/runs/${run.id}/cancel`), world.owner).expect(409)).body).code).toBe('ZENDESK_IMPORT_RUN_STATE_CONFLICT');
      expect(problemDetailsSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/runs/00000000-0000-7000-8000-00000000ffff'), world.owner).expect(404)).body).code).toBe('ZENDESK_IMPORT_RUN_NOT_FOUND');
    });

    // P4 review: «Terminar migración» and a start at the same time. Both check again in their unit of work and both write the setup, so the real store never
    // ends with a run queued on a finished migration (whose token is gone).
    it('never leaves a run queued on a migration that finished at the same time', async () => {
      const [started, finished] = await Promise.all([
        w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: false }),
        w.as(w.http.post('/v1/imports/zendesk/finish'), world.owner),
      ]);

      expect([201, 409]).toContain(started.status);
      expect([204, 409]).toContain(finished.status);
      const active = await w.connection.collection('zendesk_import_runs').countDocuments({ active: true });
      const setup = await w.connection.collection('zendesk_import_setups').findOne({});
      expect(active > 0 && setup?.['finishedAt'] !== null).toBe(false);
    });

    // ADR-0079 §4: the runner died on the last attempt of the run's task, so the run is active with no task; the sweep gives it its batch back. While its task is
    // pending (also behind another organization's import) nothing is touched; a run that lost its task and made no progress for the stale window is
    // ABANDONED instead of getting batches for ever (P4 review).
    it('lets the sweep give a panel run that lost its task a new batch, and abandon one that made no progress for hours', async () => {
      zendeskHas({ cursor: 'c1' });
      const tasks = w.connection.collection('scheduled_tasks');
      const loseTheTask = () => tasks.updateMany({ type: 'ticketing.zendesk-import-run' }, { $set: { status: 'FAILED' }, $unset: { dedupeKey: '' } });
      const lost = startedZendeskImportRunSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: true }).expect(201)).body).run;
      await loseTheTask();

      w.clock.advance({ minutes: 10 });
      await advance();
      expect(await current()).toMatchObject({ id: lost.id, state: 'COMPLETED' });

      const stale = startedZendeskImportRunSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/runs'), world.owner).send({ dryRun: true }).expect(201)).body).run;
      await loseTheTask();
      w.clock.advance({ minutes: 3 * 60 });
      await advance();
      // The agent's access token expired over those hours: read the store.
      expect(await w.connection.collection('zendesk_import_runs').find({ failureReason: 'ABANDONED' }, { projection: { state: 1 } }).toArray()).toHaveLength(1);
      expect(await w.connection.collection('zendesk_import_runs').countDocuments({ active: true })).toBe(0);
      expect(await tasks.countDocuments({ type: 'ticketing.zendesk-import-run', 'payload.runId': stale.id, status: { $ne: 'FAILED' } })).toBe(0);
    });

    it.each([
      ['post', '/v1/imports/zendesk/runs'],
      ['get', '/v1/imports/zendesk/runs'],
      ['get', '/v1/imports/zendesk/runs/current'],
      ['get', '/v1/imports/zendesk/runs/00000000-0000-7000-8000-00000000ffff'],
      ['post', '/v1/imports/zendesk/runs/00000000-0000-7000-8000-00000000ffff/cancel'],
      ['get', '/v1/imports/zendesk/runs/00000000-0000-7000-8000-00000000ffff/items'],
      ['get', '/v1/imports/zendesk/runs/00000000-0000-7000-8000-00000000ffff/report'],
      ['get', '/v1/imports/zendesk/runs/00000000-0000-7000-8000-00000000ffff/report?format=csv'],
      ['post', '/v1/imports/zendesk/finish'],
    ] as const)('answers 403 to a product administrator: %s %s', async (method, path) => {
      const res = await w.as(w.http[method](path), await world.productAdminOf(w.productA)).send(method === 'post' ? { dryRun: true } : undefined).expect(403);
      expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    });
  });
});
