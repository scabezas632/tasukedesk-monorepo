import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { AttachmentExpiredError, AttachmentNotFoundError } from '../../../shared/kernel/attachment-file.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SignatureAttachment } from '../../domain/signature-attachment.js';
import type { SignatureFileRetentionPolicy, SignatureFileRetentionReader } from '../ports/signature-file-retention.reader.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { OpenSignatureAttachment, ReadSignatureAttachmentContent } from '../signature-attachments.js';
import {
  CountExpirableSignatureFiles,
  EXPIRE_SIGNATURE_ATTACHMENTS_TASK,
  ExpireSignatureAttachments,
  SIGNATURE_ATTACHMENTS_EXPIRED,
  SIGNATURE_ATTACHMENTS_EXPIRED_TOTAL,
  expireSignatureAttachmentsTaskOf,
} from '../signature-attachment-expiry.js';
import { FakeSignatureFileStore } from './support/fake-signature-file.store.js';
import { InMemorySignatureAttachmentRepository } from './support/in-memory-signature-attachment.repository.js';

const DAY_MS = 86_400_000;
const NOW = new Date('2027-02-01T03:00:00.000Z');
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const fileIdOf = (n: number): string => `00000000-0000-7000-8000-2000000000${String(n).padStart(2, '0')}`;
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** The organization's retention as the installation context answers it, changed by the test between runs. */
class FakeRetention implements SignatureFileRetentionReader {
  policy: SignatureFileRetentionPolicy = { days: 90, configured: false };
  readonly asked: Array<string | null> = [];

  policyFor(_tenantId: TenantId, productId: string | null): Promise<SignatureFileRetentionPolicy> {
    this.asked.push(productId);
    return Promise.resolve(this.policy);
  }
}

/** A repository whose claims of the files in `taken` are lost (another run won them); `afterClaim` runs once a claim is won, before anything is deleted. */
class ContestedFiles extends InMemorySignatureAttachmentRepository {
  readonly taken = new Set<string>();
  afterClaim: (() => Promise<void>) | undefined;

  override async claimForExpiry(attachmentId: string): Promise<boolean> {
    if (this.taken.has(attachmentId)) return false;
    const won = await super.claimForExpiry(attachmentId);
    if (won) await this.afterClaim?.();
    return won;
  }
}

/** A store whose delete fails while `failing` is set, as an unreachable bucket does. */
class FailingStore extends FakeSignatureFileStore {
  failing = false;

  override delete(tenantId: TenantId, id: string): Promise<void> {
    return this.failing ? Promise.reject(new Error('store unreachable')) : super.delete(tenantId, id);
  }
}

/** The signature files unsent replies show, as ticketing answers them. */
class FakeFilesInUse {
  ids = new Set<string>();
  filesInUnsentReplies(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(this.ids));
  }
}

describe('ExpireSignatureAttachments (the retention of the signature files a product dropped, ADR-0072 §7-§10, ADR-0087 §5)', () => {
  let files: ContestedFiles;
  let inUse: FakeFilesInUse;
  let store: FailingStore;
  let events: InMemoryEventRecorder;
  let retention: FakeRetention;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let contexts: DefaultDomainContextFactory;

  beforeEach(() => {
    files = new ContestedFiles();
    inUse = new FakeFilesInUse();
    store = new FailingStore();
    events = new InMemoryEventRecorder();
    retention = new FakeRetention();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  });

  const run = (batch?: number) =>
    new ExpireSignatureAttachments({ files, fileStore: store, inUse, retention, events, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, metrics, ...(batch === undefined ? {} : { batch }) }).execute(TEST_TENANT_ID);

  /** A file of the signature, with its bytes in the store; `detachedAt` null while the signature still has it. */
  const file = async (n: number, detachedAt: Date | null, productId = PRODUCT): Promise<SignatureAttachment> => {
    const stored: SignatureAttachment = {
      id: fileIdOf(n), productId, filename: `logo-${n}.png`, type: 'png', size: 100 * n, sha256: 'a'.repeat(64), scanStatus: 'NOT_SCANNED', uploadedBy: ADA, uploadedAt: daysAgo(400), detachedAt,
    };
    await files.add(stored);
    await store.put(TEST_TENANT_ID, stored.id, stored.filename, PNG);
    return stored;
  };
  const kept = async (n: number, productId = PRODUCT): Promise<boolean> => (await files.find(productId, fileIdOf(n))).isSome() && store.has(TEST_TENANT_ID, fileIdOf(n));
  const purged = async (n: number, productId = PRODUCT): Promise<boolean> => (await files.find(productId, fileIdOf(n))).isNone() && !store.has(TEST_TENANT_ID, fileIdOf(n));
  const saved = (days = 90): void => {
    retention.policy = { days, configured: true };
  };

  it('only reports while no administrator saved the retention (ADR-0072 §10): it counts what would go, deletes nothing and records nothing', async () => {
    await file(1, daysAgo(91));
    await file(2, daysAgo(120), OTHER_PRODUCT);
    await file(3, daysAgo(10));
    await file(4, null);
    const outcome = await run();
    expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
    expect(logger.lines()).toEqual([{ event: 'signature_attachments_expiry_previewed', fields: { count: 2, bytes: 300 } }]);
    expect(await Promise.all([kept(1), kept(2, OTHER_PRODUCT), kept(3), kept(4)])).toEqual([true, true, true, true]);
    expect(store.deleted).toEqual([]);
    expect(events.events).toEqual([]);
  });

  it('purges a file detached longer ago than the saved period: its bytes go, its row keeps no name nor hash, and the purge is recorded by id and count', async () => {
    saved(90);
    await file(1, daysAgo(91));
    await file(2, daysAgo(95));
    await file(3, daysAgo(200), OTHER_PRODUCT);
    await file(4, daysAgo(89)); // detached, not yet due
    await file(5, null); // still in the signature: never purged, however old
    const outcome = await run();

    expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
    expect(await Promise.all([purged(1), purged(2), purged(3, OTHER_PRODUCT)])).toEqual([true, true, true]);
    expect(await Promise.all([kept(4), kept(5)])).toEqual([true, true]);
    expect(await files.findExpiring(10)).toEqual([]);
    const recorded = events.events.map((event) => ({ type: event.type, aggregate: [event.aggregateType, event.aggregateId, event.productId], actor: event.actor, payload: event.payload }));
    expect(recorded).toEqual([
      { type: SIGNATURE_ATTACHMENTS_EXPIRED, aggregate: ['Product', OTHER_PRODUCT, OTHER_PRODUCT], actor: { type: 'SYSTEM', id: 'attachment-retention' }, payload: { productId: OTHER_PRODUCT, attachmentIds: [fileIdOf(3)], count: 1, bytes: 300 } },
      { type: SIGNATURE_ATTACHMENTS_EXPIRED, aggregate: ['Product', PRODUCT, PRODUCT], actor: { type: 'SYSTEM', id: 'attachment-retention' }, payload: { productId: PRODUCT, attachmentIds: [fileIdOf(2), fileIdOf(1)], count: 2, bytes: 300 } },
    ]);
    expect(JSON.stringify(events.events)).not.toMatch(/logo-|aaaa/); // never a name nor a hash (golden rule 7)
    expect(logger.lines()).toEqual([{ event: 'signature_attachments_expired', fields: { count: 3, bytes: 600 } }]);
    expect(metrics.count(SIGNATURE_ATTACHMENTS_EXPIRED_TOTAL, {})).toBe(3);
  });

  it('asks the retention of every product it purges right before deleting, and of the organization to find what is due', async () => {
    saved(90);
    await file(1, daysAgo(91));
    await run();
    expect(retention.asked).toEqual([null, PRODUCT]);
  });

  it('answers a purged file as expired, as a ticket file is (410): the panel shows its label and the e-mail of a reply gets no image', async () => {
    saved(90);
    await file(1, daysAgo(91));
    await file(2, daysAgo(91), OTHER_PRODUCT);
    await run();
    const reader: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER_PRODUCT, role: 'AGENT' }], teamIds: [] };
    const open = (productId: string, attachmentId: string) => new OpenSignatureAttachment({ files, fileStore: store, reads: new ProductMemberReadPolicy() }).execute({ actor: reader, productId, attachmentId });
    const read = (productId: string, attachmentId: string) => new ReadSignatureAttachmentContent({ files, fileStore: store }).execute({ tenantId: TEST_TENANT_ID, productId, attachmentId });

    expectErr(await open(PRODUCT, fileIdOf(1)), AttachmentExpiredError);
    expectErr(await read(PRODUCT, fileIdOf(1)), AttachmentExpiredError);
    // Another product's purged file, and one that never existed, stay not found.
    expectErr(await open(PRODUCT, fileIdOf(2)), AttachmentNotFoundError);
    expectErr(await read(PRODUCT, fileIdOf(2)), AttachmentNotFoundError);
    expectErr(await open(PRODUCT, fileIdOf(9)), AttachmentNotFoundError);
    expectErr(await read(PRODUCT, fileIdOf(9)), AttachmentNotFoundError);
  });

  it('answers a file a run claimed as expired too: its bytes are being deleted', async () => {
    await file(1, daysAgo(91));
    expect(await files.claimForExpiry(fileIdOf(1))).toBe(true);
    expectErr(await new ReadSignatureAttachmentContent({ files, fileStore: store }).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT, attachmentId: fileIdOf(1) }), AttachmentExpiredError);
  });

  it('purges a batch per run and runs again at once while a batch was full', async () => {
    saved(90);
    await file(1, daysAgo(93));
    await file(2, daysAgo(92));
    await file(3, daysAgo(91));
    expect(await run(2)).toEqual({ kind: 'RESCHEDULED', runAt: NOW });
    expect(await Promise.all([purged(1), purged(2), kept(3)])).toEqual([true, true, true]);
    expect(await run(2)).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
    expect(await purged(3)).toBe(true);
  });

  it('skips a file another run claimed first: it deletes nothing of it and records nothing for it', async () => {
    saved(90);
    await file(1, daysAgo(91));
    files.taken.add(fileIdOf(1));
    await run();
    expect(await kept(1)).toBe(true);
    expect(events.events).toEqual([]);
  });

  it('never deletes more than the policy saved now: a file a lengthened period no longer makes due is given back with its bytes', async () => {
    saved(90);
    await file(1, daysAgo(91));
    files.afterClaim = () => {
      saved(365);
      return Promise.resolve();
    };
    await run();
    expect(await kept(1)).toBe(true);
    expect(await files.findExpiring(10)).toEqual([]);
    expect(events.events).toEqual([]);
    expect(logger.lines()).toContainEqual({ event: 'signature_attachment_expiry_released', fields: { tenant: TEST_TENANT_ID, attachment: fileIdOf(1) } });
  });

  it('finishes what a run that died left claimed: deletes again and records it while still due', async () => {
    saved(90);
    await file(1, daysAgo(91));
    expect(await files.claimForExpiry(fileIdOf(1))).toBe(true);
    await run();
    expect(await purged(1)).toBe(true);
    expect(events.events.map((event) => event.payload)).toEqual([{ productId: PRODUCT, attachmentIds: [fileIdOf(1)], count: 1, bytes: 100 }]);
  });

  it('gives back a leftover claim the policy saved now no longer makes due while its bytes remain, and finishes one whose bytes are already gone', async () => {
    saved(365);
    await file(1, daysAgo(91));
    await file(2, daysAgo(92));
    expect(await files.claimForExpiry(fileIdOf(1))).toBe(true);
    expect(await files.claimForExpiry(fileIdOf(2))).toBe(true);
    await store.delete(TEST_TENANT_ID, fileIdOf(2)); // the run that died deleted these bytes before it could mark the row
    await run();
    expect(await kept(1)).toBe(true);
    expect((await files.find(PRODUCT, fileIdOf(2))).isNone()).toBe(true);
    expect(await files.findExpiring(10)).toEqual([]);
    expect(events.events.map((event) => event.payload)).toEqual([{ productId: PRODUCT, attachmentIds: [fileIdOf(2)], count: 1, bytes: 200 }]);
  });

  it('leaves the claim for the next run when the store fails, recording nothing; the next run finishes it', async () => {
    saved(90);
    await file(1, daysAgo(91));
    store.failing = true;
    await expect(run()).rejects.toThrow('store unreachable');
    expect((await files.findExpiring(10)).map((claimed) => claimed.id)).toEqual([fileIdOf(1)]);
    expect(events.events).toEqual([]);
    store.failing = false;
    await run();
    expect(await purged(1)).toBe(true);
    expect(events.events).toHaveLength(1);
  });

  it('is the daily task of the organization, one at a time (dedupe key), with an empty payload', () => {
    expect(expireSignatureAttachmentsTaskOf(NOW)).toEqual({ type: EXPIRE_SIGNATURE_ATTACHMENTS_TASK, payload: {}, runAt: NOW, dedupeKey: EXPIRE_SIGNATURE_ATTACHMENTS_TASK });
    expect(EXPIRE_SIGNATURE_ATTACHMENTS_TASK).toBe('products.expire-signature-attachments');
  });

  describe('a file an unsent reply still shows (decision D3)', () => {
    it('is skipped while the reply waits, and purged by the first run after it left, never dropped', async () => {
      saved();
      await file(1, daysAgo(91));
      await file(2, daysAgo(91));
      inUse.ids = new Set([fileIdOf(1)]);

      await run();

      expect(await kept(1)).toBe(true);
      expect(await purged(2)).toBe(true);
      expect(store.deleted).toEqual([fileIdOf(2)]);

      inUse.ids = new Set();
      await run();

      expect(await purged(1)).toBe(true);
    });

    it('does not fill the batch, so files after it still go and the task does not run again at once', async () => {
      saved();
      await file(1, daysAgo(120));
      await file(2, daysAgo(91));
      inUse.ids = new Set([fileIdOf(1)]);

      const outcome = await run(1);

      expect(await purged(2)).toBe(true);
      expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: NOW });
      inUse.ids = new Set([fileIdOf(1)]);
      expect(await run(1)).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
    });

    it('gives the claim back when a reply started using it after the claim, read again right before deleting', async () => {
      saved();
      await file(1, daysAgo(91));
      files.afterClaim = () => {
        inUse.ids = new Set([fileIdOf(1)]);
        return Promise.resolve();
      };

      await run();

      expect(await kept(1)).toBe(true);
      expect(store.deleted).toEqual([]);
    });

    it('gives back a claim of a run that died, but finishes one whose bytes that run already deleted', async () => {
      saved();
      await file(1, daysAgo(91));
      await file(2, daysAgo(91));
      for (const n of [1, 2]) expect(await files.claimForExpiry(fileIdOf(n))).toBe(true);
      await store.delete(TEST_TENANT_ID, fileIdOf(2));
      inUse.ids = new Set([fileIdOf(1), fileIdOf(2)]);

      await run();

      expect(await kept(1)).toBe(true);
      expect(await files.isPurged(PRODUCT, fileIdOf(2))).toBe(true);
    });

    it('is left out of the preview, which promises only what a run would delete now', async () => {
      await file(1, daysAgo(31));
      await file(2, daysAgo(120));
      inUse.ids = new Set([fileIdOf(2)]);

      expect(await new CountExpirableSignatureFiles(files, inUse).count(30, NOW)).toEqual({ count: 1, bytes: 100 });

      await run();
      expect(logger.infos).toContainEqual({ event: 'signature_attachments_expiry_previewed', fields: { count: 0, bytes: 0 } });
    });
  });

  it('counts for the retention preview what a run with the days asked would purge, from the detachment and whatever is saved now (ADR-0072 §10, A1)', async () => {
    await file(1, daysAgo(31));
    await file(2, daysAgo(60), OTHER_PRODUCT);
    await file(3, daysAgo(29)); // detached, not yet due with 30 days
    await file(4, null); // still in the signature
    const counter = new CountExpirableSignatureFiles(files, inUse);

    expect(await counter.count(30, NOW)).toEqual({ count: 2, bytes: 300 });
    expect(await counter.count(90, NOW)).toEqual({ count: 0, bytes: 0 });
    expect(retention.asked).toEqual([]); // the preview asks for the values the administrator types, not the saved ones
    expect(store.deleted).toEqual([]);
  });
});
