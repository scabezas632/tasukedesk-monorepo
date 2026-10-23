import { createHash } from 'node:crypto';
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
    await Promise.all([ACME, GLOBEX].flatMap((tenantId) => [attachmentsOf(tenantId).deleteMany({}), cannedFilesOf(tenantId).deleteMany({})]));
    await Promise.all([db.connection, db.connection.useDb(globexDatabase, { useCache: true })].map((connection) => connection.collection(ATTACHMENT_STORE_COPIES_COLLECTION).deleteMany({})));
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
});
