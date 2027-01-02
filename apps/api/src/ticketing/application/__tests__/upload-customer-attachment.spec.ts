import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { FILES } from '../../../../test/support/files.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import {
  AttachmentRejectedError,
  AttachmentTooLargeError,
  AttachmentTypeNotAllowedError,
  AttachmentUploadNotAllowedError,
  InvalidAttachmentError,
  TooManyAttachmentsError,
} from '../../domain/ticketing.errors.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../attachment-expiry.js';
import { PURGE_PENDING_ATTACHMENTS_TASK, PurgePendingAttachments } from '../pending-attachments-purge.js';
import { MalwareScannerUnavailable } from '../ports/malware.scanner.js';
import type { MalwareScanner } from '../ports/malware.scanner.js';
import { SCAN_HELD_ATTACHMENTS_TASK } from '../scan-held-attachments.js';
import { UploadCustomerAttachment } from '../upload-customer-attachment.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MIB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const contact = (contactId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: false });
const jane = contact(JANE);
const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, apiKeyId: ADA, productId: PRODUCT, scopes: ['tickets:create'] };

class ScriptedScanner implements MalwareScanner {
  answer: ScanStatus | 'UNAVAILABLE' = ScanStatus.NOT_SCANNED;
  lastId: string | undefined;
  scan(_content: Uint8Array, attachmentId: string): Promise<ScanStatus> {
    this.lastId = attachmentId;
    return this.answer === 'UNAVAILABLE' ? Promise.reject(new MalwareScannerUnavailable()) : Promise.resolve(this.answer);
  }
}

describe('UploadCustomerAttachment (ADR-0111 §1-§3)', () => {
  const clock = new FakeClock(new Date('2026-11-12T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let scanner: ScriptedScanner;
  let scheduler: InMemoryScheduler;
  let rateLimiter: BudgetRateLimiter;
  let maxPendingPerContact: number;
  let limits = AttachmentLimits.DEFAULTS;

  beforeEach(() => {
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    scanner = new ScriptedScanner();
    scheduler = new InMemoryScheduler(ids);
    rateLimiter = new BudgetRateLimiter(30, 120);
    maxPendingPerContact = 20;
    limits = AttachmentLimits.DEFAULTS;
  });

  const upload = (actor: ActorRef = jane, filename = 'captura.png', content: Uint8Array | null = FILES.png) =>
    new UploadCustomerAttachment({ attachments, store, scanner, scheduler, contexts, limits, allowedTypes: DEFAULT_ATTACHMENT_TYPES, rateLimiter, maxPendingPerContact }).execute({
      actor,
      filename,
      content: content ?? undefined, // null: a request without a file
    });

  it('stores the file pending, owned by the contact and the product of the token, with no ticket, and schedules the cleanup and the expiry', async () => {
    const uploaded = expectOk(await upload());
    expect(uploaded).toEqual({ attachmentId: expect.any(String), filename: 'captura.png', contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED' });
    expect(attachments.snapshots()).toEqual([
      expect.objectContaining({ id: uploaded.attachmentId, ticketId: null, uploadedBy: JANE, uploaderType: 'CONTACT', productId: PRODUCT, state: AttachmentState.PENDING, type: 'png' }),
    ]);
    expect(store.size()).toBe(1);
    expect(scheduler.tasks.map((task) => task.type).sort()).toEqual([EXPIRE_ATTACHMENTS_TASK, PURGE_PENDING_ATTACHMENTS_TASK].sort());
  });

  it('takes a file as large as the installation lets a customer send, and no larger (ADR-0162 §1)', async () => {
    const pdfOf = (size: number): Uint8Array => Buffer.concat([FILES.pdf, Buffer.alloc(size - FILES.pdf.length)]);
    expectErr(await upload(jane, 'obra.pdf', pdfOf(10 * MIB + 1)), AttachmentTooLargeError);
    limits = { ...limits, maxCustomerBytes: 35 * MIB };
    expect(expectOk(await upload(jane, 'obra.pdf', pdfOf(35 * MIB))).size).toBe(35 * MIB);
    expectErr(await upload(jane, 'obra.pdf', pdfOf(35 * MIB + 1)), AttachmentTooLargeError);
  });

  // ADR-0116 §9: a group's widget names no product; the upload is owned by the contact and the group until the message that carries it lands on a ticket.
  it('stores the upload of a customer of a group pending, owned by the contact and the group, with no product and no ticket', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const uploaded = expectOk(await upload({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, groupId: GROUP, companyScope: false }));
    const [stored] = attachments.snapshots();
    expect(stored).toEqual(expect.objectContaining({ id: uploaded.attachmentId, ticketId: null, uploadedBy: JANE, uploaderType: 'CONTACT', groupId: GROUP, state: AttachmentState.PENDING }));
    expect(stored).not.toHaveProperty('productId');
  });

  it.each<[string, ActorRef]>([
    ['an agent', ada],
    ['a service with an API key', service],
  ])('refuses %s (golden rule 9: the use case decides)', async (_, actor) => {
    expectErr(await upload(actor), AttachmentUploadNotAllowedError);
    expect(attachments.snapshots()).toEqual([]);
  });

  it.each<[string, string, Uint8Array | null, new (...args: never[]) => unknown]>([
    ['no file', 'a.png', null, InvalidAttachmentError],
    ['an empty file', 'a.png', new Uint8Array(0), InvalidAttachmentError],
    ['a name with nothing left', ' \u0000 ', FILES.png, InvalidAttachmentError],
    ['a file over 10 MB', 'big.pdf', Buffer.concat([FILES.pdf, Buffer.alloc(10 * MIB)]), AttachmentTooLargeError],
    ['an executable named as a PDF', 'factura.pdf', FILES.exe, AttachmentTypeNotAllowedError],
  ])('refuses %s, storing nothing', async (_, filename, content, error) => {
    expectErr(await upload(jane, filename, content), error as never);
    expect(attachments.snapshots()).toEqual([]);
    expect(store.size()).toBe(0);
  });

  it('counts each upload of the contact and answers 429 past the limit, with when to try again', async () => {
    rateLimiter = new BudgetRateLimiter(2, 120);
    expectOk(await upload());
    expectOk(await upload());
    expect(expectErr(await upload(), RateLimitedError).retryAfterSeconds).toBe(120);
    expectOk(await upload(contact(JOHN))); // another contact has a budget of their own
    expect(attachments.snapshots()).toHaveLength(3);
  });

  it('checks the file before it counts the upload: a refused file spends no slot of the rate limit', async () => {
    rateLimiter = new BudgetRateLimiter(1, 120);
    expectErr(await upload(jane, 'factura.pdf', FILES.exe), AttachmentTypeNotAllowedError);
    expectErr(await upload(jane, 'a.png', null), InvalidAttachmentError);
    expectOk(await upload());
    expectErr(await upload(), RateLimitedError);
  });

  it('refuses a new upload while the contact has the most pending ones, until a message links them or the cleanup deletes them', async () => {
    maxPendingPerContact = 2;
    expectOk(await upload());
    expectOk(await upload());
    expectErr(await upload(), TooManyAttachmentsError);
    expectOk(await upload(contact(JOHN)));
    clock.advance({ milliseconds: DAY_MS });
    await new PurgePendingAttachments({ attachments, store, clock, logger: new FakeAppLogger() }).execute(TEST_TENANT_ID);
    expect(attachments.snapshots()).toEqual([]); // the cleanup takes the contact's uploads like any other (ADR-0111 §1)
    expectOk(await upload());
  });

  it('refuses a file the configured scanner found infected, keeping nothing of it', async () => {
    scanner.answer = ScanStatus.INFECTED;
    expectErr(await upload(), AttachmentRejectedError);
    expect(attachments.snapshots()).toEqual([]);
    expect(store.size()).toBe(0);
  });

  // ADR-0194 §1
  it.each(['UNAVAILABLE', ScanStatus.PENDING] as const)('holds the file when the configured scanner says %s (never NOT_SCANNED), and schedules its scan', async (answer) => {
    scanner.answer = answer;
    const uploaded = expectOk(await upload());
    expect(uploaded.scanStatus).toBe('PENDING');
    expect(scanner.lastId).toBe(uploaded.attachmentId);
    expect(attachments.snapshots()).toEqual([expect.objectContaining({ id: uploaded.attachmentId, state: AttachmentState.PENDING, scanStatus: 'PENDING' })]);
    expect(store.size()).toBe(1);
    expect(scheduler.tasks.map((task) => task.type).sort()).toEqual([EXPIRE_ATTACHMENTS_TASK, PURGE_PENDING_ATTACHMENTS_TASK, SCAN_HELD_ATTACHMENTS_TASK].sort());
  });

  it('schedules the scan of a held file before its row exists, so none is left that nobody will scan', async () => {
    scanner.answer = 'UNAVAILABLE';
    attachments.add = () => Promise.reject(new Error('the process died here'));
    await expect(upload()).rejects.toThrow('the process died here');
    expect(scheduler.tasks.map((task) => task.type)).toEqual([SCAN_HELD_ATTACHMENTS_TASK]);
  });
});
