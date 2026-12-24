import { createHash } from 'node:crypto';
import { Schema } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAttachmentStore } from '../../../../../../test/in-memory/in-memory-attachment.store.js';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { DIRECTORY_COLLECTIONS } from '../../../../../shared/infrastructure/directory/directory.schema.js';
import { toBinary } from '../../../../../shared/infrastructure/persistence/uuid-binary.js';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { TenantId } from '../../../../../shared/kernel/tenant-id.js';
import { AttachmentStoreCopy, COPYABLE_ATTACHMENT_STATES } from '../../../../application/attachment-store-copy.js';
import { CANNED_RESPONSE_ATTACHMENTS_COLLECTION } from '../../../../../canned-responses/infrastructure/persistence/canned-response-attachment.schema.js';
import { SIGNATURE_ATTACHMENTS_COLLECTION } from '../../../../../products/infrastructure/persistence/signature-attachment.schema.js';
import type { AttachmentStore } from '../../../../application/ports/attachment.store.js';
import { ATTACHMENTS_COLLECTION } from '../../../persistence/attachment.schema.js';
import { GridFsAttachmentStore } from '../../gridfs-attachment.store.js';
import { ATTACHMENT_STORE_COPIES_COLLECTION, MongoAttachmentCopyDatabase } from '../mongo-attachment-copy.database.js';

const ACME = TenantId('00000000-0000-7000-8000-0000000000a1');
const GLOBEX = TenantId('00000000-0000-7000-8000-0000000000b2');
const INITECH = TenantId('00000000-0000-7000-8000-0000000000c3');
const PAIR = { previous: 'gridfs', current: 's3:aws/bucket/attachments' };
const idOf = (n: number): string => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;

describe('MongoAttachmentCopyDatabase (the rows and checkpoints of attachments copy-store)', () => {
  let db: TestDatabase;
  let globexDatabase: string;
  let database: MongoAttachmentCopyDatabase;

  const attachmentsOf = (tenantId: TenantId) => (tenantId === GLOBEX ? db.connection.useDb(globexDatabase, { useCache: true }) : db.connection).collection(ATTACHMENTS_COLLECTION);

  async function row(tenantId: TenantId, n: number, state: string, content = `content ${n}`): Promise<void> {
    const bytes = Buffer.from(content);
    await attachmentsOf(tenantId).insertOne({
      _id: toBinary(idOf(n)),
      tenantId: toBinary(tenantId),
      state,
      type: 'pdf',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      pii: { filename: 'Jane Canary - RUT.pdf' },
    } as never);
  }

  const cannedFilesOf = (tenantId: TenantId) => (tenantId === GLOBEX ? db.connection.useDb(globexDatabase, { useCache: true }) : db.connection).collection(CANNED_RESPONSE_ATTACHMENTS_COLLECTION);

  /** A quick reply's own file (ADR-0080 §7): no state, kept as long as its row exists. */
  async function cannedFile(tenantId: TenantId, n: number, content = `content ${n}`): Promise<void> {
    const bytes = Buffer.from(content);
    await cannedFilesOf(tenantId).insertOne({
      _id: toBinary(idOf(n)),
      tenantId: toBinary(tenantId),
      cannedResponseId: toBinary(idOf(900)),
      type: 'png',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      scanStatus: 'CLEAN',
      pii: { filename: 'Jane Canary - logo.png' },
    } as never);
  }

  const signatureFilesOf = (tenantId: TenantId) => (tenantId === GLOBEX ? db.connection.useDb(globexDatabase, { useCache: true }) : db.connection).collection(SIGNATURE_ATTACHMENTS_COLLECTION);

  /**
   * A file of a product's signature (ADR-0087 §5): attached (`detachedAt: null`) or detached, both with their bytes. `expiring`, a detached one its retention
   * claimed (its bytes being deleted); `purged`, the row the retention left without bytes, name or hash (ADR-0072 §8, assumption A3).
   */
  async function signatureFile(
    tenantId: TenantId,
    n: number,
    options: { readonly detached?: boolean; readonly expiring?: boolean; readonly purged?: boolean; readonly sha256Of?: string } = {},
  ): Promise<void> {
    const bytes = Buffer.from(`content ${n}`);
    const sha256 = createHash('sha256').update(options.sha256Of ?? bytes).digest('hex');
    await signatureFilesOf(tenantId).insertOne({
      _id: toBinary(idOf(n)),
      tenantId: toBinary(tenantId),
      productId: toBinary(idOf(800)),
      type: 'png',
      size: bytes.length,
      scanStatus: 'CLEAN',
      uploadedBy: toBinary(idOf(700)),
      uploadedAt: new Date('2026-10-01T00:00:00Z'),
      detachedAt: options.detached === true || options.expiring === true || options.purged === true ? new Date('2026-10-02T00:00:00Z') : null,
      ...(options.purged === true
        ? { expiryState: 'EXPIRED', expiredAt: new Date('2026-10-10T00:00:00Z') }
        : { sha256, pii: { filename: 'Jane Canary - signature.png' }, ...(options.expiring === true ? { expiryState: 'EXPIRING' } : {}) }),
    } as never);
  }

  beforeAll(async () => {
    db = await openTestDatabase();
    globexDatabase = `${db.dbName}_globex`;
    // INITECH lives in the shared database too and has no attachment: an organization with nothing to copy.
    await db.directory.collection(DIRECTORY_COLLECTIONS.tenants).insertMany([
      { _id: toBinary(GLOBEX), location: { kind: 'DATABASE', database: globexDatabase } },
      { _id: toBinary(ACME), location: { kind: 'SHARED' } },
      { _id: toBinary(INITECH), location: { kind: 'SHARED' } },
    ] as never[]);
    database = new MongoAttachmentCopyDatabase(db.connection, db.directory, new FakeClock(new Date('2026-10-20T12:00:00Z')));
  });
  afterAll(async () => {
    await db.connection.useDb(globexDatabase).dropDatabase();
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([ACME, GLOBEX].flatMap((tenantId) => [attachmentsOf(tenantId).deleteMany({}), cannedFilesOf(tenantId).deleteMany({}), signatureFilesOf(tenantId).deleteMany({})]));
    await Promise.all([db.connection, db.connection.useDb(globexDatabase, { useCache: true })].map((connection) => connection.collection(ATTACHMENT_STORE_COPIES_COLLECTION).deleteMany({})));
  });

  it('creates neither a collection nor an index for the models a step reads through', async () => {
    const uri = new URL(db.uri);
    uri.pathname = `/${db.dbName}`;
    const opened = await MongoAttachmentCopyDatabase.open(uri.toString(), { serverSelectionTimeoutMs: 5000, clock: new FakeClock() });
    try {
      const model = opened.tenantModels().model('Untouched', new Schema({ name: { type: String, index: true } }, { collection: 'untouched' }));
      for (const tenantId of [ACME, GLOBEX]) {
        await opened.tenants.run(tenantId, async () => {
          await opened.tenantModels().ready();
          await model.init();
        });
      }
      for (const connection of [db.connection, db.connection.useDb(globexDatabase, { useCache: true })]) expect((await connection.listCollections()).map(({ name }) => name)).not.toContain('untouched');
    } finally {
      await opened.close();
    }
  });

  it('lists every organization of the directory, in id order', async () => {
    expect(await database.organizations()).toEqual([ACME, GLOBEX, INITECH]);
  });

  it('reads the rows of one organization in its own location, in _id order, in the asked states, after a cursor and up to a limit', async () => {
    await row(ACME, 3, 'LINKED');
    await row(ACME, 1, 'PENDING');
    await row(ACME, 2, 'DELETING');
    await row(ACME, 4, 'LINKED');
    await row(GLOBEX, 5, 'LINKED');

    expect((await database.rowsAfter(ACME, undefined, COPYABLE_ATTACHMENT_STATES, 10)).map((found) => found.attachmentId)).toEqual([idOf(1), idOf(3), idOf(4)]);
    expect((await database.rowsAfter(ACME, idOf(1), COPYABLE_ATTACHMENT_STATES, 1)).map((found) => found.attachmentId)).toEqual([idOf(3)]);
    expect(await database.rowsAfter(GLOBEX, undefined, COPYABLE_ATTACHMENT_STATES, 10)).toEqual([
      { attachmentId: idOf(5), type: 'pdf', size: 9, sha256: createHash('sha256').update('content 5').digest('hex') },
    ]);
  });

  it('reads the files of the quick replies too, merged with the attachments in one _id order, so one checkpoint covers both (ADR-0080 §7)', async () => {
    await row(ACME, 1, 'LINKED');
    await cannedFile(ACME, 2);
    await row(ACME, 3, 'DELETING');
    await row(ACME, 4, 'PENDING');
    await cannedFile(ACME, 5);
    await cannedFile(GLOBEX, 6);

    expect((await database.rowsAfter(ACME, undefined, COPYABLE_ATTACHMENT_STATES, 10)).map((found) => found.attachmentId)).toEqual([idOf(1), idOf(2), idOf(4), idOf(5)]);
    expect((await database.rowsAfter(ACME, idOf(1), COPYABLE_ATTACHMENT_STATES, 2)).map((found) => found.attachmentId)).toEqual([idOf(2), idOf(4)]);
    expect(await database.rowsAfter(ACME, idOf(4), COPYABLE_ATTACHMENT_STATES, 10)).toEqual([{ attachmentId: idOf(5), type: 'png', size: 9, sha256: createHash('sha256').update('content 5').digest('hex') }]);
    expect((await database.rowsAfter(INITECH, undefined, COPYABLE_ATTACHMENT_STATES, 10))).toEqual([]);
  });

  it('answers a quick reply file as kept while its row exists, and gone once its reply deleted it', async () => {
    await cannedFile(ACME, 2);
    expect(await database.stateOf(ACME, idOf(2))).toBe('LINKED');
    expect(await database.stateOf(INITECH, idOf(2))).toBeUndefined();
    await cannedFilesOf(ACME).deleteMany({});
    expect(await database.stateOf(ACME, idOf(2))).toBeUndefined();
  });

  it('never reads the rows of another organization of the same database', async () => {
    await row(ACME, 1, 'LINKED');

    expect(await database.rowsAfter(INITECH, undefined, COPYABLE_ATTACHMENT_STATES, 10)).toEqual([]);
  });

  it('reads the state of one row now, only within its organization', async () => {
    await row(ACME, 1, 'EXPIRING');
    await row(GLOBEX, 2, 'LINKED');

    expect(await database.stateOf(ACME, idOf(1))).toBe('EXPIRING');
    expect(await database.stateOf(GLOBEX, idOf(2))).toBe('LINKED');
    expect(await database.stateOf(ACME, idOf(9))).toBeUndefined();
    expect(await database.stateOf(INITECH, idOf(1))).toBeUndefined();
  });

  it('keeps a checkpoint per organization and per pair of stores, in the organization database, with no file name or content', async () => {
    expect(await database.lastCopied(GLOBEX, PAIR)).toBeUndefined();

    await database.advance(GLOBEX, PAIR, idOf(1));
    await database.advance(GLOBEX, PAIR, idOf(2));

    expect(await database.lastCopied(GLOBEX, PAIR)).toBe(idOf(2));
    expect(await database.lastCopied(ACME, PAIR)).toBeUndefined();
    expect(await database.lastCopied(GLOBEX, { ...PAIR, current: 's3:aws/other/attachments' })).toBeUndefined();
    const stored = await db.connection.useDb(globexDatabase, { useCache: true }).collection(ATTACHMENT_STORE_COPIES_COLLECTION).find({}).toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ previous: PAIR.previous, current: PAIR.current, updatedAt: new Date('2026-10-20T12:00:00Z') });
  });

  it('copies from GridFS through the registry of the tenant locations, an organization of its own database included, and verifies it', async () => {
    const previous = new GridFsAttachmentStore(database.tenantModels());
    for (const [tenantId, n] of [[ACME, 1], [GLOBEX, 2]] as const) {
      await row(tenantId, n, 'LINKED');
      await previous.put({ tenantId, attachmentId: idOf(n) }, [Buffer.from(`content ${n}`)]);
    }
    const current = new InMemoryAttachmentStore();
    const copy = new AttachmentStoreCopy({ previous, current, source: database, checkpoints: database, pair: PAIR, log: { log: () => undefined, warn: () => undefined } });

    expect((await copy.copy()).total).toMatchObject({ copied: 2, missing: 0, mismatched: 0 });
    expect(current.has({ tenantId: GLOBEX, attachmentId: idOf(2) })).toBe(true);
    expect(await database.lastCopied(GLOBEX, PAIR)).toBe(idOf(2));
    expect((await copy.verify()).complete).toBe(true);
  });

  describe('the files of the products signatures (product_signature_attachments, ADR-0087 §5)', () => {
    const silent = { log: () => undefined, warn: () => undefined };
    const copyBetween = (previous: AttachmentStore, current: AttachmentStore) => new AttachmentStoreCopy({ previous, current, source: database, checkpoints: database, pair: PAIR, log: silent });

    it('reads attached and detached signature files, merged with the attachments and the quick replies files in one _id order, and skips a purged one', async () => {
      await row(ACME, 1, 'LINKED');
      await signatureFile(ACME, 2);
      await cannedFile(ACME, 3);
      await signatureFile(ACME, 4, { detached: true });
      await signatureFile(ACME, 5, { purged: true });
      await signatureFile(ACME, 6);
      await signatureFile(ACME, 7, { expiring: true });

      expect((await database.rowsAfter(ACME, undefined, COPYABLE_ATTACHMENT_STATES, 10)).map((found) => found.attachmentId)).toEqual([idOf(1), idOf(2), idOf(3), idOf(4), idOf(6)]);
      expect((await database.rowsAfter(ACME, idOf(2), COPYABLE_ATTACHMENT_STATES, 2)).map((found) => found.attachmentId)).toEqual([idOf(3), idOf(4)]);
      expect(await database.rowsAfter(ACME, idOf(4), COPYABLE_ATTACHMENT_STATES, 10)).toEqual([{ attachmentId: idOf(6), type: 'png', size: 9, sha256: createHash('sha256').update('content 6').digest('hex') }]);
    });

    it('never reads the signature files of another organization, in the same database or in its own', async () => {
      await signatureFile(ACME, 1);
      await signatureFile(GLOBEX, 2);

      expect(await database.rowsAfter(INITECH, undefined, COPYABLE_ATTACHMENT_STATES, 10)).toEqual([]);
      expect((await database.rowsAfter(GLOBEX, undefined, COPYABLE_ATTACHMENT_STATES, 10)).map((found) => found.attachmentId)).toEqual([idOf(2)]);
      expect(await database.stateOf(INITECH, idOf(1))).toBeUndefined();
      expect(await database.stateOf(GLOBEX, idOf(1))).toBeUndefined();
    });

    it('marks a signature file its retention claimed only when `EXPIRING` is asked for, and a copy over it waits for the release', async () => {
      await signatureFile(ACME, 1, { expiring: true });
      await row(ACME, 2, 'EXPIRING');
      await signatureFile(ACME, 3, { purged: true });

      expect(await database.rowsAfter(ACME, undefined, COPYABLE_ATTACHMENT_STATES, 10)).toEqual([]);
      const walked = await database.rowsAfter(ACME, undefined, [...COPYABLE_ATTACHMENT_STATES, 'EXPIRING'], 10);
      expect(walked.map((copyable) => [copyable.attachmentId, copyable.claimed])).toEqual([[idOf(1), true], [idOf(2), true]]);
    });

    it('answers a signature file as kept while it has its bytes, attached or detached, and not copyable once its retention claimed or purged it, or gone', async () => {
      await signatureFile(ACME, 1);
      await signatureFile(ACME, 2, { detached: true });
      await signatureFile(ACME, 3, { purged: true });
      await signatureFile(ACME, 4, { expiring: true });

      expect(await database.stateOf(ACME, idOf(1))).toBe('LINKED');
      expect(await database.stateOf(ACME, idOf(2))).toBe('LINKED');
      expect(await database.stateOf(ACME, idOf(3))).toBe('EXPIRED');
      expect(await database.stateOf(ACME, idOf(4))).toBe('EXPIRING');
      await signatureFilesOf(ACME).deleteMany({});
      expect(await database.stateOf(ACME, idOf(1))).toBeUndefined();
    });

    it('copies them from GridFS, an organization of its own database included, waits for one being purged, skips a purged one, and verifies them', async () => {
      const previous = new GridFsAttachmentStore(database.tenantModels());
      for (const [tenantId, n, detached] of [[ACME, 1, false], [ACME, 2, true], [GLOBEX, 3, false]] as const) {
        await signatureFile(tenantId, n, { detached });
        await previous.put({ tenantId, attachmentId: idOf(n) }, [Buffer.from(`content ${n}`)]);
      }
      await signatureFile(ACME, 4, { purged: true });
      await signatureFile(ACME, 5, { expiring: true });
      await previous.put({ tenantId: ACME, attachmentId: idOf(5) }, [Buffer.from('content 5')]);
      const current = new InMemoryAttachmentStore();
      const copy = copyBetween(previous, current);

      expect((await copy.copy()).total).toEqual({ copied: 3, alreadyPresent: 0, missing: 0, mismatched: 0, claimed: 1, bytes: 27 });
      expect(current.has({ tenantId: ACME, attachmentId: idOf(2) })).toBe(true);
      expect(current.has({ tenantId: GLOBEX, attachmentId: idOf(3) })).toBe(true);
      expect(current.has({ tenantId: ACME, attachmentId: idOf(4) })).toBe(false);
      expect(current.has({ tenantId: ACME, attachmentId: idOf(5) })).toBe(false);
      expect(await database.lastCopied(ACME, PAIR)).toBe(idOf(2));
      const verified = await copy.verify();
      expect(verified.total).toEqual({ present: 3, missing: 0, mismatched: 0, claimed: 1, bytes: 27 });
      expect(verified.complete).toBe(false); // the claim may be given back
    });

    it('does not count as copied a signature file whose bytes measure another SHA-256 than its row, and reports it by id', async () => {
      const previous = new InMemoryAttachmentStore();
      await signatureFile(ACME, 1, { sha256Of: 'other bytes' });
      await previous.put({ tenantId: ACME, attachmentId: idOf(1) }, [Buffer.from('content 1')]);

      const report = await copyBetween(previous, new InMemoryAttachmentStore()).copy();

      expect(report.complete).toBe(false);
      expect(report.organizations.find((counts) => counts.tenantId === ACME)).toMatchObject({ copied: 0, mismatched: 1, mismatchedIds: [idOf(1)] });
    });

    it('resumes an interrupted copy after the last signature file it went past', async () => {
      const healthy = new InMemoryAttachmentStore();
      for (const n of [1, 2, 3]) {
        await signatureFile(ACME, n);
        await healthy.put({ tenantId: ACME, attachmentId: idOf(n) }, [Buffer.from(`content ${n}`)]);
      }
      const failing: AttachmentStore = {
        put: (key, content, options) => healthy.put(key, content, options),
        delete: (key) => healthy.delete(key),
        open: (key) => (key.attachmentId === idOf(2) ? Promise.reject(new Error('store down')) : healthy.open(key)),
      };
      const current = new InMemoryAttachmentStore();

      await expect(copyBetween(failing, current).copy()).rejects.toThrow('store down');
      expect(await database.lastCopied(ACME, PAIR)).toBe(idOf(1));
      const resumed = await copyBetween(healthy, current).copy();

      expect(resumed.organizations.find((counts) => counts.tenantId === ACME)).toMatchObject({ copied: 2, missing: 0 });
      expect([1, 2, 3].every((n) => current.has({ tenantId: ACME, attachmentId: idOf(n) }))).toBe(true);
    });

    it('counts with --verify the signature files the current store still lacks, by id, and never a purged one', async () => {
      const current = new InMemoryAttachmentStore();
      await signatureFile(ACME, 1);
      await current.put({ tenantId: ACME, attachmentId: idOf(1) }, [Buffer.from('content 1')]);
      await signatureFile(ACME, 2, { detached: true });
      await signatureFile(ACME, 3, { purged: true });

      const report = await copyBetween(new InMemoryAttachmentStore(), current).verify();

      expect(report.complete).toBe(false);
      expect(report.organizations.find((counts) => counts.tenantId === ACME)).toMatchObject({ present: 1, missing: 1, missingIds: [idOf(2)] });
    });
  });
});
