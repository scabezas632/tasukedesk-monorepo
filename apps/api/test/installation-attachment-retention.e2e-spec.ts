import { attachmentRetentionPreviewSchema, attachmentRetentionSchema, attachmentSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { AttachmentRetentionReader } from '../src/ticketing/application/ports/attachment-retention.reader.js';
import { ATTACHMENT_RETENTION_READER } from '../src/ticketing/ticketing.tokens.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const RETENTION = '/v1/installation/attachment-retention';
const CONFIGURED = 'installation.attachment-retention-configured';

/** ADR-0072 §5, §6, §9, §10 through the real app: «Conservar los adjuntos», its preview before a save, and who may save it. */
describe('the attachment retention: /v1/installation/attachment-retention', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } });

  beforeEach(async () => {
    await Promise.all(['retention_settings', 'attachments'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.root) }, { $set: { tenantAdmin: true } });
  });

  const policy = () => w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, () => w.app.get<AttachmentRetentionReader>(ATTACHMENT_RETENTION_READER).policyFor(TEST_TENANT_ID, w.productA));
  /** A ticket of product A with one file on a note, uploaded now. */
  const ticketWithFile = async (): Promise<string> => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const file = attachmentSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).attach('file', FILES.pdf, 'Jane Canary - RUT.pdf').expect(201)).body).id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: '', attachmentIds: [file] }).expect(201);
    return ticketId;
  };
  const preview = (days: number | string, startsFrom: string) => w.as(w.http.get(`${RETENTION}/preview`).query({ days, startsFrom }), w.agent(w.root));

  it('reads the defaults, not configured, while the organization never saved it, and never cached', async () => {
    const res = await w.as(w.http.get(RETENTION), w.agent(w.root)).expect(200);

    expect(attachmentRetentionSchema.parse(res.body)).toEqual({ days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(await policy()).toEqual({ days: 90, startsFrom: 'TICKET_RESOLVED', configured: false });
  });

  it('previews the linked files and bytes the next run would delete, by the mode asked', async () => {
    const ticketId = await ticketWithFile();
    const eightDaysAgo = new Date(w.clock.now().getTime() - 8 * 86_400_000); // moved in the store: the agent's token would not outlive a jump of the clock
    await w.connection.collection('attachments').updateMany({}, { $set: { uploadedAt: eightDaysAgo } });

    expect(attachmentRetentionPreviewSchema.parse((await preview(7, 'UPLOADED').expect(200)).body)).toEqual({ count: 1, bytes: FILES.pdf.length, signatureFiles: { count: 0, bytes: 0 } });
    expect((await preview(9, 'UPLOADED').expect(200)).body).toEqual({ count: 0, bytes: 0, signatureFiles: { count: 0, bytes: 0 } });
    expect((await preview(7, 'TICKET_RESOLVED').expect(200)).body).toEqual({ count: 0, bytes: 0, signatureFiles: { count: 0, bytes: 0 } }); // an open ticket keeps its files

    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    expect((await preview(7, 'TICKET_RESOLVED').expect(200)).body).toEqual({ count: 0, bytes: 0, signatureFiles: { count: 0, bytes: 0 } }); // resolved just now
    await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { retentionStartsAt: eightDaysAgo } });
    expect((await preview(7, 'TICKET_RESOLVED').expect(200)).body).toEqual({ count: 1, bytes: FILES.pdf.length, signatureFiles: { count: 0, bytes: 0 } });
    expect(await w.count('attachments', { state: 'LINKED' })).toBe(1); // a preview deletes nothing
  });

  it('is saved by the organization administrator, read by ticketing, and the change goes to the outbox with the values and the count only', async () => {
    const res = await w.as(w.http.put(RETENTION), w.agent(w.root)).send({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 4 }).expect(200);

    expect(attachmentRetentionSchema.parse(res.body)).toEqual({ days: 30, startsFrom: 'UPLOADED', configured: true, configuredAt: w.clock.now().toISOString() });
    expect(await policy()).toEqual({ days: 30, startsFrom: 'UPLOADED', configured: true });
    expect(await w.count('retention_settings')).toBe(1);
    const events = await w.connection.collection('outbox').find({ type: CONFIGURED }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 4 });

    await w.as(w.http.put(RETENTION), w.agent(w.root)).send({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 5 }).expect(200);
    expect(await w.count('outbox', { type: CONFIGURED })).toBe(1);
  });

  it('is read and previewed by a product administrator, who cannot save it', async () => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.sam, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    await w.as(w.http.get(RETENTION), w.agent(w.sam)).expect(200);
    await w.as(w.http.get(`${RETENTION}/preview`).query({ days: 30, startsFrom: 'UPLOADED' }), w.agent(w.sam)).expect(200);

    const res = await w.as(w.http.put(RETENTION), w.agent(w.sam)).send({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 0 }).expect(403);
    expect(w.problem(res).code).toBe('INSUFFICIENT_ROLE');
    expect(await w.count('retention_settings')).toBe(0);
  });

  it('is neither read, previewed nor saved by an agent without administration', async () => {
    await w.as(w.http.get(RETENTION), w.agent(w.ada)).expect(403);
    await w.as(w.http.get(`${RETENTION}/preview`).query({ days: 30, startsFrom: 'UPLOADED' }), w.agent(w.ada)).expect(403);
    await w.as(w.http.put(RETENTION), w.agent(w.ada)).send({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 0 }).expect(403);
  });

  it('takes days from 7 to 3650 and a known mode only', async () => {
    for (const body of [{ days: 6, startsFrom: 'UPLOADED', confirmedCount: 0 }, { days: 3651, startsFrom: 'UPLOADED', confirmedCount: 0 }, { days: 30, startsFrom: 'CLOSED', confirmedCount: 0 }, { days: 30, startsFrom: 'UPLOADED' }]) {
      expect(w.problem(await w.as(w.http.put(RETENTION), w.agent(w.root)).send(body).expect(422)).code).toBe('VALIDATION_FAILED');
    }
    expect(w.problem(await preview(3651, 'UPLOADED').expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await preview('ninety', 'UPLOADED').expect(422)).code).toBe('VALIDATION_FAILED');
    expect(await w.count('retention_settings')).toBe(0);
  });
});
