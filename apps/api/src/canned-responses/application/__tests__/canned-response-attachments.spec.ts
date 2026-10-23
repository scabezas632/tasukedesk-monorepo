import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeCannedResponseProductDirectory, FakeCannedResponseTeamDirectory, FakeCannedResponseTopicDirectory } from '../../../../test/fakes/fake-canned-response-directories.js';
import { FakeCannedResponseFileStore } from '../../../../test/fakes/fake-canned-response-file.store.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCannedResponseAttachmentRepository } from '../../../../test/fakes/in-memory-canned-response-attachment.repository.js';
import { InMemoryCannedResponseRepository } from '../../../../test/fakes/in-memory-canned-response.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { AttachmentNotFoundError, AttachmentTooLargeError, AttachmentTypeNotAllowedError, ScanStatus, TooManyAttachmentsError } from '../../../shared/kernel/attachment-file.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { CannedResponseArchivedError, CannedResponseNotAllowedError, CannedResponseNotArchivedError, CannedResponseNotFoundError, InvalidCannedResponseError } from '../../domain/canned-response.errors.js';
import { CANNED_RESPONSE_UPDATED } from '../../domain/canned-response.js';
import { AttachmentNotAvailableError } from '../../../ticketing/domain/ticketing.errors.js';
import { AddCannedResponseAttachment, OpenCannedResponseAttachment, RemoveCannedResponseAttachment } from '../canned-response-attachments.js';
import { ArchiveCannedResponse, CreateCannedResponse, DeleteCannedResponse, UpdateCannedResponse } from '../canned-response-administration.js';
import type { CannedResponseAdministrationDeps } from '../canned-response-administration.js';
import { CannedResponsePolicy } from '../canned-response.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const MIB = 1024 * 1024;

const agent = (role: 'AGENT' | 'PRODUCT_ADMIN' | null, teamIds: readonly string[], agentId = ADA): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const member = agent('AGENT', [HELP_DESK]);
const outsider = agent('AGENT', [], GRACE);
const admin = agent('PRODUCT_ADMIN', [], GRACE);
const stranger = agent(null, [], GRACE);

const pdf = (size = 10): Uint8Array => new Uint8Array(size).fill(37);

describe('the files of a quick reply (ADR-0078 §7, §8)', () => {
  let replies: InMemoryCannedResponseRepository;
  let files: InMemoryCannedResponseAttachmentRepository;
  let store: FakeCannedResponseFileStore;
  let logger: FakeAppLogger;
  let deps: CannedResponseAdministrationDeps;

  beforeEach(() => {
    replies = new InMemoryCannedResponseRepository();
    files = new InMemoryCannedResponseAttachmentRepository();
    store = new FakeCannedResponseFileStore();
    logger = new FakeAppLogger();
    deps = {
      replies,
      teams: new FakeCannedResponseTeamDirectory().add({ id: HELP_DESK, productId: PRODUCT, level: 1 }),
      topics: new FakeCannedResponseTopicDirectory(),
      products: new FakeCannedResponseProductDirectory().add(PRODUCT, 'Acme'),
      policy: new CannedResponsePolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-22T12:00:00.000Z')), new FakeIdGenerator()),
      files,
      fileStore: store,
      fileLimits: { maxFiles: 10, maxTotalBytes: 18 * MIB },
      logger,
    };
  });

  const createReply = async (): Promise<string> =>
    expectOk(await new CreateCannedResponse(deps).execute({ actor: member, productId: PRODUCT, scope: 'TEAM', teamId: HELP_DESK, usage: 'ANY', title: 'Cotización', shortcut: null, topicIds: [], text: 'Adjunto la cotización' }))
      .cannedResponseId;
  /** A product reply: every agent of the product sees it, only the PRODUCT_ADMIN manages it. */
  const createProductReply = async (): Promise<string> =>
    expectOk(await new CreateCannedResponse(deps).execute({ actor: admin, productId: PRODUCT, scope: 'PRODUCT', usage: 'ANY', title: 'Del producto', shortcut: null, topicIds: [], text: 'x' })).cannedResponseId;
  const upload = (cannedResponseId: string, actor: ActorRef = member, content: Uint8Array | undefined = pdf()) =>
    new AddCannedResponseAttachment(deps).execute({ actor, cannedResponseId, filename: 'Cotización.pdf', content });

  describe('AddCannedResponseAttachment', () => {
    it('stores the bytes, keeps the row with its name and facts, and records the reply updated', async () => {
      const id = await createReply();
      store.scanStatus = ScanStatus.CLEAN;
      const uploaded = expectOk(await upload(id));
      expect(uploaded).toMatchObject({ filename: 'Cotización.pdf', contentType: 'application/pdf', size: 10, scanStatus: 'CLEAN' });
      expect(store.has(TEST_TENANT_ID, uploaded.attachmentId)).toBe(true);
      expect(files.all()).toMatchObject([{ id: uploaded.attachmentId, cannedResponseId: id, filename: 'Cotización.pdf', type: 'pdf', size: 10, scanStatus: 'CLEAN', uploadedBy: ADA }]);
      expect((await replies.findById(id)).unwrap().toSnapshot().attachments).toEqual([{ id: uploaded.attachmentId, size: 10 }]);
      expect(replies.outbox.map((event) => event.type).at(-1)).toBe(CANNED_RESPONSE_UPDATED);
      expect(JSON.stringify(replies.outbox)).not.toContain('Cotización');
    });

    it('keeps an infected file too: it is held back when the reply is inserted', async () => {
      const id = await createReply();
      store.scanStatus = ScanStatus.INFECTED;
      expect(expectOk(await upload(id)).scanStatus).toBe('INFECTED');
    });

    it.each<[string, ActorRef, boolean, abstract new (...args: never[]) => DomainError]>([
      ['an agent who does not see the team reply', stranger, false, CannedResponseNotFoundError],
      ['an agent outside the team, who does not see its replies', outsider, false, CannedResponseNotFoundError],
      ['an agent who sees a product reply without managing it', member, true, CannedResponseNotAllowedError],
    ])('refuses %s and stores nothing', async (_, actor, product, error) => {
      const id = product ? await createProductReply() : await createReply();
      expectErr(await upload(id, actor), error);
      expect(store.bytes.size).toBe(0);
      expect(files.all()).toEqual([]);
    });

    it('answers not found for a reply that does not exist', async () => {
      expectErr(await upload('00000000-0000-7000-8000-0000000000ff'), CannedResponseNotFoundError);
    });

    it('refuses a file on an archived reply', async () => {
      const id = await createReply();
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: member, cannedResponseId: id }));
      expectErr(await upload(id), CannedResponseArchivedError);
      expect(store.bytes.size).toBe(0);
    });

    it('passes on what the store refuses (the type, the size) and keeps nothing', async () => {
      const id = await createReply();
      store.refuseNext = new AttachmentTypeNotAllowedError('DENIED');
      expectErr(await upload(id), AttachmentTypeNotAllowedError);
      expect(files.all()).toEqual([]);
    });

    it('refuses an eleventh file before it stores it', async () => {
      const id = await createReply();
      for (let n = 0; n < 10; n += 1) expectOk(await upload(id));
      const before = store.bytes.size;
      expectErr(await upload(id), TooManyAttachmentsError);
      expect(store.bytes.size).toBe(before);
    });

    it('refuses a file that takes the reply over 18 MB together, and deletes the bytes it stored', async () => {
      const id = await createReply();
      expectOk(await upload(id, member, pdf(10 * MIB)));
      expectOk(await upload(id, member, pdf(8 * MIB)));
      const refused = expectErr(await upload(id, member, pdf(1)), AttachmentTooLargeError);
      expect(refused.scope).toBe('MESSAGE');
      expect(files.all()).toHaveLength(2);
      expect(store.bytes.size).toBe(2);
    });
  });

  describe('RemoveCannedResponseAttachment', () => {
    it('removes the row and then the bytes, and records the reply updated', async () => {
      const id = await createReply();
      const { attachmentId } = expectOk(await upload(id));
      expectOk(await new RemoveCannedResponseAttachment(deps).execute({ actor: member, cannedResponseId: id, attachmentId: attachmentId.toUpperCase() }));
      expect(files.all()).toEqual([]);
      expect(store.has(TEST_TENANT_ID, attachmentId)).toBe(false);
      expect((await replies.findById(id)).unwrap().toSnapshot().attachments).toEqual([]);
    });

    it('answers not found for a file of another reply, and removes nothing', async () => {
      const id = await createReply();
      const other = expectOk(await new CreateCannedResponse(deps).execute({ actor: member, productId: PRODUCT, scope: 'PERSONAL', usage: 'ANY', title: 'Mía', shortcut: null, topicIds: [], text: 'x' })).cannedResponseId;
      const { attachmentId } = expectOk(await upload(other));
      expectErr(await new RemoveCannedResponseAttachment(deps).execute({ actor: member, cannedResponseId: id, attachmentId }), AttachmentNotFoundError);
      expect(files.all()).toHaveLength(1);
    });

    it('refuses an agent who sees the reply without managing it', async () => {
      const id = await createProductReply();
      const { attachmentId } = expectOk(await upload(id, admin));
      expectErr(await new RemoveCannedResponseAttachment(deps).execute({ actor: member, cannedResponseId: id, attachmentId }), CannedResponseNotAllowedError);
      expect(store.has(TEST_TENANT_ID, attachmentId)).toBe(true);
    });

    it('keeps the last file of a reply without text', async () => {
      const id = await createReply();
      const { attachmentId } = expectOk(await upload(id));
      expectOk(await new UpdateCannedResponse(deps).execute({ actor: member, cannedResponseId: id, text: '' }));
      expectErr(await new RemoveCannedResponseAttachment(deps).execute({ actor: member, cannedResponseId: id, attachmentId }), InvalidCannedResponseError);
      expect(files.all()).toHaveLength(1);
    });

    it('logs, with ids only, bytes it could not delete once the row is gone', async () => {
      const id = await createReply();
      const { attachmentId } = expectOk(await upload(id));
      store.failDeletes = true;
      expectOk(await new RemoveCannedResponseAttachment(deps).execute({ actor: member, cannedResponseId: id, attachmentId }));
      expect(files.all()).toEqual([]);
      expect(logger.warnings).toEqual([{ event: 'canned_response_file_delete_failed', fields: { cannedResponseId: id, attachmentId } }]);
    });
  });

  describe('DeleteCannedResponse', () => {
    it('deletes its own files from the store with it; archiving keeps them', async () => {
      const id = await createReply();
      const first = expectOk(await upload(id)).attachmentId;
      const second = expectOk(await upload(id)).attachmentId;
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: member, cannedResponseId: id }));
      expect(store.bytes.size).toBe(2);
      expectOk(await new DeleteCannedResponse(deps).execute({ actor: member, cannedResponseId: id }));
      expect(files.all()).toEqual([]);
      expect(store.deleted.sort()).toEqual([first, second].sort());
    });

    it('deletes no file when the reply is not deleted', async () => {
      const id = await createReply();
      expectOk(await upload(id));
      expectErr(await new DeleteCannedResponse(deps).execute({ actor: member, cannedResponseId: id }), CannedResponseNotArchivedError);
      expect(files.all()).toHaveLength(1);
      expect(store.deleted).toEqual([]);
    });
  });

  describe('OpenCannedResponseAttachment', () => {
    const open = (cannedResponseId: string, attachmentId: string, actor: ActorRef = member) => new OpenCannedResponseAttachment(deps).execute({ actor, cannedResponseId, attachmentId });
    const read = async (content: AsyncIterable<Uint8Array>): Promise<number[]> => {
      const bytes: number[] = [];
      for await (const chunk of content) bytes.push(...chunk);
      return bytes;
    };

    it('hands the file to whoever manages the reply: its name, type and bytes', async () => {
      const id = await createReply();
      store.scanStatus = ScanStatus.CLEAN;
      const { attachmentId } = expectOk(await upload(id));
      const file = expectOk(await open(id, attachmentId));
      expect(file).toMatchObject({ filename: 'Cotización.pdf', contentType: 'application/pdf', size: 10, inlinable: false });
      expect(await read(file.content)).toEqual([...pdf()]);
    });

    it('hands a product reply\'s file to an agent who uses it without managing it', async () => {
      const id = await createProductReply();
      const { attachmentId } = expectOk(await upload(id, admin));
      expect(expectOk(await open(id, attachmentId, member)).size).toBe(10);
    });

    it('hands the file of an archived reply too: its page still shows it', async () => {
      const id = await createReply();
      const { attachmentId } = expectOk(await upload(id));
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: member, cannedResponseId: id }));
      expectOk(await open(id, attachmentId));
    });

    it.each<[string, ActorRef]>([
      ['an agent outside the team', outsider],
      ['an agent without a role in the product', stranger],
    ])('answers not found to %s', async (_, actor) => {
      const id = await createReply();
      const { attachmentId } = expectOk(await upload(id));
      expectErr(await open(id, attachmentId, actor), CannedResponseNotFoundError);
    });

    it('answers not found for a file of another reply, and for one that does not exist', async () => {
      const id = await createReply();
      const other = await createProductReply();
      const { attachmentId } = expectOk(await upload(other, admin));
      expectErr(await open(id, attachmentId), AttachmentNotFoundError);
      expectErr(await open(id, '00000000-0000-7000-8000-0000000000ff'), AttachmentNotFoundError);
      expectErr(await open(id, 'not-an-id'), AttachmentNotFoundError);
    });

    it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('never serves a %s file (ADR-0049 §5)', async (scanStatus) => {
      const id = await createReply();
      store.scanStatus = scanStatus;
      const { attachmentId } = expectOk(await upload(id));
      expectErr(await open(id, attachmentId), AttachmentNotAvailableError);
    });

    it('fails, rather than answers, when the store lost the bytes of a file it should hold', async () => {
      const id = await createReply();
      const { attachmentId } = expectOk(await upload(id));
      store.bytes.clear();
      await expect(open(id, attachmentId)).rejects.toThrow();
    });
  });
});
