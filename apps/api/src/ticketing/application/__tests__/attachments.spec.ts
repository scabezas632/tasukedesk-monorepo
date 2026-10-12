import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { FILES } from '../../../../test/support/files.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  AttachmentTooLargeError,
  AttachmentTypeNotAllowedError,
  AttachmentUploadNotAllowedError,
  InvalidAttachmentError,
  TicketNotFoundError,
} from '../../domain/ticketing.errors.js';
import { PURGE_PENDING_ATTACHMENTS_TASK, PurgePendingAttachments } from '../pending-attachments-purge.js';
import type { MalwareScanner } from '../ports/malware.scanner.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { UploadAttachment } from '../upload-attachment.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const SAM = '00000000-0000-7000-8000-0000000000e3';
const BOB = '00000000-0000-7000-8000-0000000000e4';
const DAY_MS = 24 * 60 * 60 * 1000;

const agent = (agentId: string, role: 'AGENT' | 'SUPERVISOR', teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const sam = agent(SAM, 'SUPERVISOR', []);
const bob = agent(BOB, 'AGENT', ['00000000-0000-7000-8000-0000000000b9'], OTHER_PRODUCT);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

class FixedScanner implements MalwareScanner {
  status: ScanStatus = ScanStatus.NOT_SCANNED;
  scanned = 0;
  scan(): Promise<ScanStatus> {
    this.scanned += 1;
    return Promise.resolve(this.status);
  }
}

describe('attachments of messages (ADR-0049)', () => {
  const clock = new FakeClock(new Date('2026-10-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const access = new TicketAccessPolicy();
  let tickets: InMemoryTicketRepository;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let scanner: FixedScanner;
  let scheduler: InMemoryScheduler;
  let logger: FakeAppLogger;
  let limits: AttachmentLimitsConfig;
  let ticketId: string;

  const upload = (actor: ActorRef, filename: string, content: Uint8Array, onTicket = ticketId) =>
    new UploadAttachment({ tickets, access, attachments, store, scanner, scheduler, contexts, limits, allowedTypes: DEFAULT_ATTACHMENT_TYPES }).execute({ actor, ticketId: onTicket, filename, content });
  const uploaded = async (actor: ActorRef = ada, filename = 'captura.png', content: Uint8Array = FILES.png): Promise<string> => expectOk(await upload(actor, filename, content)).attachmentId;
  const stateOf = async (attachmentId: string) => (await attachments.findById(attachmentId)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    scanner = new FixedScanner();
    scheduler = new InMemoryScheduler(ids);
    logger = new FakeAppLogger();
    limits = AttachmentLimits.DEFAULTS;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  describe('UploadAttachment', () => {
    it('stores the bytes and a pending row tied to the agent and the ticket, and answers what the panel shows', async () => {
      const result = expectOk(await upload(ada, 'Captura del error.png', FILES.png));
      expect(result).toEqual({ attachmentId: expect.any(String), filename: 'Captura del error.png', contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED' });
      expect(await stateOf(result.attachmentId)).toMatchObject({ ticketId, uploadedBy: ADA, state: AttachmentState.PENDING, messageId: null, type: 'png' });
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: result.attachmentId })).toBe(true);
    });

    it('schedules the cleanup of the organization a day after the upload, one task at a time', async () => {
      await uploaded();
      clock.advance({ minutes: 5 });
      await uploaded();
      expect(scheduler.pending()).toEqual([
        { id: expect.any(String), type: PURGE_PENDING_ATTACHMENTS_TASK, payload: {}, runAt: new Date(clock.now().getTime() - 5 * 60_000 + DAY_MS), dedupeKey: PURGE_PENDING_ATTACHMENTS_TASK, status: 'PENDING' },
      ]);
    });

    it.each<[string, ActorRef]>([
      ['a member of the owner team', ada],
      ['a supervisor of the product', sam],
    ])('lets %s upload: whoever may write a note', async (_, actor) => {
      expectOk(await upload(actor, 'a.png', FILES.png));
    });

    it('refuses the customer who owns the ticket, and tells anybody else the ticket does not exist', async () => {
      expectErr(await upload(customer, 'a.png', FILES.png), AttachmentUploadNotAllowedError);
      expectErr(await upload(bob, 'a.png', FILES.png), TicketNotFoundError);
      expectErr(await upload(ada, 'a.png', FILES.png, '00000000-0000-7000-8000-00000000dead'), TicketNotFoundError);
    });

    it.each<[string, string, Uint8Array, new (...args: never[]) => unknown]>([
      ['an executable named as a PDF', 'factura.pdf', FILES.exe, AttachmentTypeNotAllowedError],
      ['an HTML page', 'page.html', FILES.html, AttachmentTypeNotAllowedError],
      ['an empty file', 'vacío.txt', new Uint8Array(0), InvalidAttachmentError],
      ['a file without a name', '   ', FILES.png, InvalidAttachmentError],
    ])('refuses %s and stores nothing', async (_, filename, content, type) => {
      const result = await upload(ada, filename, content);
      expect(result.isErr()).toBe(true);
      expect(result.unwrapErr()).toBeInstanceOf(type);
      expect(attachments.snapshots()).toEqual([]);
      expect(scheduler.pending()).toEqual([]);
    });

    it('refuses a file over the per-file limit of the installation', async () => {
      limits = { ...AttachmentLimits.DEFAULTS, maxFileBytes: FILES.png.length - 1 };
      expect(expectErr(await upload(ada, 'a.png', FILES.png), AttachmentTooLargeError).scope).toBe('FILE');
    });

    it('keeps what the scanner said (NOT_SCANNED without one)', async () => {
      scanner.status = ScanStatus.INFECTED;
      const result = expectOk(await upload(ada, 'a.pdf', FILES.pdf));
      expect(result.scanStatus).toBe('INFECTED');
      expect(scanner.scanned).toBe(1);
    });
  });

  describe('PurgePendingAttachments (the cleanup, ADR-0049 §1)', () => {
    const purge = () => new PurgePendingAttachments({ attachments, store, clock, logger }).execute(TEST_TENANT_ID);

    it('deletes the bytes and the row of each upload nobody linked within a day, and keeps the others', async () => {
      const stale = await uploaded();
      clock.advance({ minutes: 60 });
      const fresh = await uploaded();
      clock.advance({ milliseconds: DAY_MS - 60 * 60_000 });
      const outcome = await purge();
      expect((await attachments.findById(stale)).isNone()).toBe(true);
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: stale })).toBe(false);
      expect((await attachments.findById(fresh)).isSome()).toBe(true);
      expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + 60 * 60_000) }); // when the fresh one expires
      expect(logger.infos).toEqual([{ event: 'pending_attachments_purged', fields: { count: 1 } }]);
    });

    it('is idempotent and recurring: with nothing pending it looks again in a day', async () => {
      const stale = await uploaded();
      clock.advance({ milliseconds: DAY_MS });
      await purge();
      const again = await purge();
      expect(store.deleted.filter((key) => key.attachmentId === stale)).toHaveLength(1);
      expect(again).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY_MS) });
    });

    it('finishes the deletion of a file a run claimed and did not delete', async () => {
      const file = await uploaded();
      clock.advance({ milliseconds: DAY_MS });
      expect(await attachments.claimForDeletion(file)).toBe(true); // a run claimed it and died before deleting
      await purge();
      expect((await attachments.findById(file)).isNone()).toBe(true);
    });
  });
});
