import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Model } from 'mongoose';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ErasureNote } from '../../../application/ports/erasure-register.js';
import { ErasureRegisterSchema } from '../erasure-register.schema.js';
import type { ErasureRegisterDoc } from '../erasure-register.schema.js';
import { MongoErasureRegister, registerFileKeyOf } from '../mongo-erasure-register.js';

const idOf = (kind: string, n: number): string => `019a0000-0000-7000-8000-0000000000${kind}${n}`;
const [ANA, T1, T2, T3, NOTE] = [idOf('c', 1), idOf('a', 1), idOf('a', 2), idOf('a', 3), idOf('b', 1)];
const [FIRST, SECOND] = [idOf('d', 1), idOf('d', 2)];
const AT = new Date('2027-03-11T15:00:00.000Z');
const note = (requestId: string, over: Partial<ErasureNote> = {}): ErasureNote => ({
  requestId, at: AT, contactIds: [ANA], addresses: ['ana@acme.test'], erased: [T1], inCopy: [T2], kept: [T3], texts: [NOTE], traces: { imports: ['zendesk:7'], mails: ['m1@acme.test'] }, ...over,
});

/** ADR-0191 §8: what was erased, in the database and in a file outside it. */
describe('MongoErasureRegister', () => {
  let db: TestDatabase;
  let model: Model<ErasureRegisterDoc>;
  let files: InMemoryAttachmentStore;
  let register: MongoErasureRegister;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ErasureRegisterDoc>('ErasureRegister', ErasureRegisterSchema);
    await model.init();
  });
  beforeEach(async () => {
    await model.collection.deleteMany({});
    files = new InMemoryAttachmentStore();
    register = new MongoErasureRegister(scoped(model), files);
  });
  afterAll(async () => {
    await db.close();
  });

  const fileText = async (tenant = TEST_TENANT_ID): Promise<string> => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of (await files.open(registerFileKeyOf(tenant))).unwrap()) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  };
  const requests = async () => (await register.all()).map(({ requestId }) => requestId);
  /** A backup from before any erasure. */
  const restore = () => model.collection.deleteMany({});

  it('keeps the ids and the date, and neither an address nor a Message-ID, in the database and in the file', async () => {
    await register.note(note(FIRST));
    const [{ isTheirs, ...erasure }] = (await register.all()) as [Awaited<ReturnType<MongoErasureRegister['all']>>[number]];
    expect(erasure).toEqual({ requestId: FIRST, at: AT, contactIds: [ANA], erased: [T1], inCopy: [T2], kept: [T3], texts: [NOTE], here: true });
    expect([isTheirs('ana@acme.test'), isTheirs('eva@acme.test')]).toEqual([true, false]);
    for (const written of [JSON.stringify(await model.collection.find({}).toArray()), await fileText()]) expect(written).not.toContain('@');
    expect(await register.status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 0 });
  });

  it('knows what the import and the mail would bring back', async () => {
    await register.note(note(FIRST));
    expect([await register.hasImport('zendesk:7'), await register.hasImport('zendesk:8')]).toEqual([true, false]);
    expect([await register.hasEmail('m1@acme.test'), await register.hasEmail('m2@acme.test')]).toEqual([true, false]);
    await inTenant(OTHER_TENANT_ID, async () => expect([await register.hasImport('zendesk:7'), await register.hasEmail('m1@acme.test'), await register.all()]).toEqual([false, false, []]));
  });

  it('adds what a second run reaches and forgets nothing of the first, whose traces are erased by then', async () => {
    await register.note(note(FIRST));
    await register.note(note(FIRST, { at: new Date('2027-03-12T15:00:00.000Z'), erased: [T1, T3], addresses: ['ana@home.test'], traces: { imports: [], mails: ['m9@acme.test'] } }));
    const [erasure] = await register.all();
    expect(erasure).toMatchObject({ at: AT, erased: [T1, T3], inCopy: [T2] });
    expect(['ana@acme.test', 'ana@home.test'].map((address) => erasure!.isTheirs(address))).toEqual([true, true]);
    expect([await register.hasImport('zendesk:7'), await register.hasEmail('m1@acme.test'), await register.hasEmail('m9@acme.test')]).toEqual([true, true, true]);
  });

  it('still knows every erasure after the database loses them, until each one is done again', async () => {
    await register.note(note(FIRST));
    await register.note(note(SECOND));
    await restore();
    expect(await requests()).toEqual([FIRST, SECOND]);
    expect(await register.status()).toEqual({ erasures: 2, toReapply: 2, notCopied: 0 });
    await register.reapplied(FIRST);
    expect((await register.all()).map(({ here }) => here)).toEqual([true, false]);
    expect(await register.status()).toEqual({ erasures: 2, toReapply: 1, notCopied: 0 });
    expect([await register.hasImport('zendesk:7'), (await register.all())[0]!.isTheirs('ana@acme.test')]).toEqual([true, true]);
  });

  it('takes for unknown one that the database has only in part: the backup is from the middle of it', async () => {
    await register.note(note(FIRST));
    const [middle] = await model.collection.find({}).toArray();
    await register.note(note(FIRST, { erased: [T1, T3] }));
    await restore();
    await model.collection.insertOne(middle!);
    expect((await register.all()).map(({ here, erased }) => ({ here, erased }))).toEqual([{ here: false, erased: [T1, T3] }]);
    expect(await register.status()).toEqual({ erasures: 1, toReapply: 1, notCopied: 0 });
  });

  it('does not lose what only the file knows when somebody is erased after a restore', async () => {
    await register.note(note(FIRST));
    await restore();
    await register.note(note(SECOND));
    expect(await requests()).toEqual([FIRST, SECOND]);
    expect(await register.status()).toEqual({ erasures: 2, toReapply: 1, notCopied: 0 });
  });

  it('says that the file lacks one, and copies it with the next', async () => {
    await register.note(note(FIRST));
    await files.delete(registerFileKeyOf(TEST_TENANT_ID));
    expect(await register.status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 1 });
    await register.copyOut();
    expect(await register.status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 0 });
  });

  it('writes the file again when another erasure was noted while it wrote', async () => {
    const put = files.put.bind(files);
    let raced = false;
    files.put = async (...args) => {
      if (!raced) {
        raced = true;
        await register.note(note(SECOND)); // it writes both, and this one, older, writes over it
      }
      return put(...args);
    };
    await register.note(note(FIRST));
    expect(await register.status()).toEqual({ erasures: 2, toReapply: 0, notCopied: 0 });
  });

  it('refuses a file it cannot read instead of writing over it', async () => {
    await files.put(registerFileKeyOf(TEST_TENANT_ID), [Buffer.from('{"version":2}')]);
    await expect(register.note(note(FIRST))).rejects.toThrow('The register of erasures cannot be read');
    expect(await fileText()).toBe('{"version":2}');
  });

  it('keeps the file of each organization apart', () => {
    const [mine, other] = [registerFileKeyOf(TEST_TENANT_ID), registerFileKeyOf(OTHER_TENANT_ID)];
    expect(mine).toEqual({ tenantId: TEST_TENANT_ID, attachmentId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/) });
    expect(other.attachmentId).not.toBe(mine.attachmentId); // GridFS keeps those of a shared database in one bucket
  });
});
