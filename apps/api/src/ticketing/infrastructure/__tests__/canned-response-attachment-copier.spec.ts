import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { CannedResponseFileToCopy } from '../../../canned-responses/application/ports/canned-response-attachment.copier.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ScanStatus } from '../../../shared/kernel/attachment-file.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CopyIntoPendingAttachment } from '../../application/copy-into-pending-attachment.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { AttachmentLimits, AttachmentState } from '../../domain/attachment.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketingCannedResponseAttachmentCopier } from '../canned-response-attachment-copier.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const BILLING = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c9';
const JANE = '00000000-0000-7000-8000-0000000000e9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const FILE = '00000000-0000-7000-8000-000000000101';
const BYTES = Buffer.from('%PDF-1.7 the quotation');

const agent = (teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });
const file = (overrides: Partial<CannedResponseFileToCopy> = {}): CannedResponseFileToCopy => ({
  id: FILE,
  filename: 'Cotización.pdf',
  type: 'pdf',
  size: BYTES.length,
  sha256: createHash('sha256').update(BYTES).digest('hex'),
  scanStatus: ScanStatus.CLEAN,
  ...overrides,
});

/** Ticketing's side of inserting a quick reply's files (ADR-0078 §7): pending uploads of the ticket for whoever may upload on it. */
describe('TicketingCannedResponseAttachmentCopier', () => {
  let tickets: InMemoryTicketRepository;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  const clock = new FakeClock(new Date('2026-10-22T12:00:00.000Z'));

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: FILE }, [BYTES]);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)), productId: PRODUCT, ownerTeamId: HELP_DESK, statusId: STATUS, workflowVersion: 1, source: 'WEB', topicId: null, contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ids.next(), firstMessageBody: 'Hola',
        },
        new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  const copier = () =>
    new TicketingCannedResponseAttachmentCopier(
      tickets,
      new TicketAccessPolicy(),
      new CopyIntoPendingAttachment({ attachments, store, scheduler: new InMemoryScheduler(ids), limits: AttachmentLimits.DEFAULTS, clock, unitOfWork: new InMemoryUnitOfWork() }),
      ids,
    );

  it('copies each file into a new pending upload of the agent on the ticket, with the same bytes', async () => {
    const [copy] = await copier().copyIntoTicket(agent([HELP_DESK]), ticketId.toUpperCase(), [file()]);
    if (copy === undefined || !copy.copied) throw new Error('expected a copy');
    expect(copy.fileId).toBe(FILE);
    expect((await attachments.findById(copy.attachmentId)).unwrap().toSnapshot()).toMatchObject({ ticketId, uploadedBy: ADA, state: AttachmentState.PENDING, filename: 'Cotización.pdf', scanStatus: 'CLEAN' });
    expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: copy.attachmentId })).toBe(true);
  });

  it('copies nothing for whoever may not upload on the ticket, and for a ticket that is not there', async () => {
    expect(await copier().copyIntoTicket(agent([BILLING]), ticketId, [file()])).toEqual([{ fileId: FILE, copied: false, reason: 'UPLOAD_NOT_ALLOWED' }]);
    expect(await copier().copyIntoTicket(agent([HELP_DESK]), 'not-an-id', [file()])).toEqual([{ fileId: FILE, copied: false, reason: 'UPLOAD_NOT_ALLOWED' }]);
    expect(await attachments.findByIds([FILE])).toEqual([]);
  });

  it('reports a file whose bytes are gone or whose type is unknown as not available, and copies the others', async () => {
    const gone = '00000000-0000-7000-8000-000000000102';
    const copies = await copier().copyIntoTicket(agent([HELP_DESK]), ticketId, [file({ id: gone }), file({ type: 'exe' }), file()]);
    expect(copies.map((copy) => (copy.copied ? 'COPIED' : copy.reason))).toEqual(['NOT_AVAILABLE', 'NOT_AVAILABLE', 'COPIED']);
  });
});
