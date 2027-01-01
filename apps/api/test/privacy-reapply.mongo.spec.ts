import type { Connection } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { erasureRegisterOver } from '../src/privacy/infrastructure/persistence/erasure-register.factory.js';
import { ERASURE_REGISTER_COLLECTION } from '../src/privacy/infrastructure/persistence/erasure-register.schema.js';
import { registerFileKeyOf } from '../src/privacy/infrastructure/persistence/mongo-erasure-register.js';
import { copyErasureRegister } from '../src/privacy/infrastructure/reapply/copy-erasure-register.js';
import { erasureStatusOf } from '../src/privacy/infrastructure/reapply/erasure-status.js';
import { runPrivacyCommand } from '../src/privacy/infrastructure/reapply/privacy.command.js';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { InstallationDatabase } from '../src/shared/infrastructure/persistence/installation-database.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { attachmentStoreOf } from '../src/ticketing/infrastructure/attachments/attachment-store.factory.js';
import { parseAttachmentsEnv } from '../src/ticketing/infrastructure/attachments/attachments.config.js';
import { runAttachmentsCommand } from '../src/ticketing/infrastructure/attachments/copy-store/attachments.command.js';
import { FakeS3Server } from './support/fake-s3-server.js';
import { openTestDatabase } from './support/mongo.js';
import type { TestDatabase } from './support/mongo.js';

const ACME = TenantId('00000000-0000-7000-8000-0000000000a1');
const GLOBEX = TenantId('00000000-0000-7000-8000-0000000000b2');
const idOf = (n: number): string => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const [ANA, EVA, PRODUCT, STATUS, CLOSED, TEAM] = [1, 2, 3, 4, 5, 6].map(idOf) as [string, string, string, string, string, string];
const [HERS, OPEN, REQUEST, OTHER_REQUEST] = [11, 12, 21, 22].map(idOf) as [string, string, string, string];
const ERASED_AT = new Date('2027-02-01T10:00:00.000Z');
const BEFORE = new Date('2027-01-05T10:00:00.000Z');
/** Whatever says who she is. */
const OF_ANA = /\bana\b|perez|ana@acme/i;

/** ADR-0191 §8: `privacy reapply` over an installation whose database is an old backup, with the files in S3 where the backup does not reach. */
describe('privacy reapply', () => {
  let db: TestDatabase;
  let globex: Connection;
  let s3: FakeS3Server;
  let env: NodeJS.ProcessEnv;
  let installation: InstallationDatabase;

  beforeAll(async () => {
    db = await openTestDatabase();
    globex = db.connection.useDb(`${db.dbName}_globex`, { useCache: true });
    await db.directory.collection(DIRECTORY_COLLECTIONS.tenants).insertMany([
      { _id: toBinary(ACME), location: { kind: 'SHARED' } },
      { _id: toBinary(GLOBEX), location: { kind: 'DATABASE', database: globex.name } },
    ] as never[]);
    installation = new InstallationDatabase(db.connection, db.directory);
  });
  afterAll(async () => {
    await globex.dropDatabase();
    await db.close();
  });
  beforeEach(async () => {
    s3 = new FakeS3Server();
    const uri = new URL(db.uri);
    uri.pathname = `/${db.dbName}`;
    env = { MONGODB_URI: uri.toString(), ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'files', ATTACHMENT_S3_REGION: 'us-east-1', ATTACHMENT_S3_ENDPOINT: await s3.start() };
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await s3.stop();
    for (const connection of [db.connection, globex]) for (const { name } of await connection.listCollections()) if (!name.startsWith('system.')) await connection.collection(name).deleteMany({});
  });

  const databaseOf = (tenantId: TenantId): Connection => (tenantId === GLOBEX ? globex : db.connection);
  const insert = async (tenantId: TenantId, name: string, id: string, doc: Record<string, unknown>): Promise<void> =>
    void (await databaseOf(tenantId)
      .collection(name)
      .insertOne({ _id: toBinary(id), tenantId: toBinary(tenantId), version: 1, ...doc } as never));
  const row = (tenantId: TenantId, name: string, id: string) => databaseOf(tenantId).collection(name).findOne({ _id: toBinary(id) });
  const contact = (tenantId: TenantId, id: string, name: string): Promise<void> =>
    insert(tenantId, 'contacts', id, { companyId: null, identities: [], affectedBy: [], createdAt: BEFORE, pii: { email: `${name.toLowerCase()}@acme.test`, emailDomain: 'acme.test', displayName: name, phone: null } });
  const ticket = async (tenantId: TenantId, id: string, contactId: string, over: Record<string, unknown> = {}): Promise<void> => {
    await insert(tenantId, 'tickets', id, {
      number: `IBU-${id.slice(-2)}`, productId: toBinary(PRODUCT), ownerTeamId: toBinary(TEAM), assigneeId: null, state: 'PRODUCT', statusId: toBinary(STATUS), statusCategory: 'SOLVED', workflowVersion: 1,
      discard: null, priority: 'NORMAL', source: 'EMAIL', externalId: null, contactId: toBinary(contactId), contact: { companyId: null, pii: { displayName: 'Ana Perez', email: 'ana@acme.test' } }, createdAt: BEFORE,
      pii: { subject: 'Ana cannot sign in', excerpt: 'I am Ana' }, sla: null, ...over,
    });
    await insert(tenantId, 'messages', idOf(Number(id.slice(-2)) + 100), {
      ticketId: toBinary(id), visibility: 'PUBLIC', author: { type: 'CONTACT', id: toBinary(contactId) }, createdAt: BEFORE, reply: null, pii: { body: 'I am Ana Perez', copyAdd: ['copy@acme.test'] },
    });
  };
  /** The backup: Ana is back with her two tickets, one of them still open, and Eva was always there. */
  const backup = async (tenantId: TenantId): Promise<void> => {
    await contact(tenantId, ANA, 'Ana');
    await contact(tenantId, EVA, 'Eva');
    await ticket(tenantId, HERS, ANA);
    await ticket(tenantId, OPEN, ANA, { statusCategory: 'OPEN' });
  };
  const catalog = (tenantId: TenantId): Promise<void> =>
    insert(tenantId, 'status_catalogs', PRODUCT, {
      defaultNewStatusId: toBinary(STATUS),
      statuses: [
        { id: toBinary(idOf(7)), name: 'Old', category: 'CLOSED', archived: true, syncRole: null },
        { id: toBinary(CLOSED), name: 'Closed', category: 'CLOSED', archived: false, syncRole: null },
      ],
    });
  const request = (tenantId: TenantId, id: string, finishedAt: Date | null, startedAt: Date | null = ERASED_AT): Promise<void> => {
    const by = toBinary(TEAM);
    const run = { confirmedAt: BEFORE, confirmedBy: by, startsAt: ERASED_AT, startedAt, finishedAt, reach: { contactIds: [toBinary(ANA)], erased: [toBinary(HERS), toBinary(OPEN)], inCopy: [], texts: [] }, counts: { tickets: 2, inCopy: 0, texts: 0 }, steps: [], external: [] };
    return insert(tenantId, 'personal_data_requests', id, { sequence: 1, kind: 'ERASURE', pii: { name: null, email: 'ana@acme.test', copyAddresses: [], erasedAddresses: ['ana@acme.test'] }, askedOn: '2027-01-30', dueOn: '2027-03-01', identityCheck: null, ticket: null, extension: null, erasure: { contactIds: [toBinary(ANA)], kept: [], texts: [] }, run, outcome: null, openedBy: by, openedAt: BEFORE });
  };
  const register = () => erasureRegisterOver(parseAttachmentsEnv(env), installation.tenantModels(), installation.tenants);
  /** What was erased after the backup: the file has it, and the database that was restored does not. */
  const erasedAfterTheBackup = async (tenantId: TenantId, requestId: string): Promise<void> => {
    await installation.tenants.run(tenantId, () =>
      register().note({ requestId, at: ERASED_AT, contactIds: [ANA], addresses: ['ana@acme.test', 'copy@acme.test'], erased: [HERS, OPEN], inCopy: [], kept: [], texts: [], traces: { imports: [], mails: [] } }),
    );
    await databaseOf(tenantId).collection(ERASURE_REGISTER_COLLECTION).deleteMany({});
  };
  const status = () => erasureStatusOf(installation, parseAttachmentsEnv(env));
  const reapply = async (...args: string[]): Promise<{ readonly code: number; readonly lines: string[] }> => {
    const chunks: string[] = [];
    const code = await runPrivacyCommand(args.length === 0 ? ['reapply'] : args, env, { write: (text) => chunks.push(text) });
    return { code, lines: chunks.join('').trimEnd().split('\n') };
  };
  const everythingOf = async (tenantId: TenantId): Promise<string> => {
    const connection = databaseOf(tenantId);
    return JSON.stringify(await Promise.all(['contacts', 'tickets', 'messages'].map((name) => connection.collection(name).find({}).toArray())));
  };

  it('erases again whoever a backup brought back, in every organization, and says it with ids and counts only', async () => {
    for (const [tenantId, requestId] of [[ACME, REQUEST], [GLOBEX, OTHER_REQUEST]] as const) {
      await backup(tenantId);
      await catalog(tenantId);
      await erasedAfterTheBackup(tenantId, requestId);
      expect(await everythingOf(tenantId)).toMatch(OF_ANA);
    }
    expect(await status()).toEqual({ erasures: 2, toReapply: 2, notCopied: 0 });

    expect(await reapply()).toEqual({
      code: 0,
      lines: [
        `privacy_reapply_organization tenant=${ACME} erasures=1 incomplete=0`,
        `privacy_reapply_organization tenant=${GLOBEX} erasures=1 incomplete=0`,
        'privacy_reapply_finished organizations=2 erasures=2 incomplete=0 failed=0',
      ],
    });

    for (const tenantId of [ACME, GLOBEX]) {
      expect(await everythingOf(tenantId)).not.toMatch(OF_ANA);
      expect([await row(tenantId, 'contacts', ANA), (await row(tenantId, 'contacts', EVA))?.['pii']]).toEqual([null, expect.objectContaining({ displayName: 'Eva' })]);
      const open = await row(tenantId, 'tickets', OPEN);
      expect([open?.['statusCategory'], fromBinary(open?.['statusId'] as never)]).toEqual(['CLOSED', CLOSED]);
    }
    expect(await status()).toEqual({ erasures: 2, toReapply: 0, notCopied: 0 });
    expect(await databaseOf(ACME).collection('outbox').countDocuments({})).toBe(0); // nothing is told to anybody
    expect((await reapply()).code).toBe(0); // it can run again
  });

  it('says what is left, and keeps counting it as not erased', async () => {
    await backup(ACME); // without a catalog nobody knows how to close the open ticket
    await erasedAfterTheBackup(ACME, REQUEST);
    const { code, lines } = await reapply();
    expect(code).toBe(1);
    expect(lines[0]).toBe(`privacy_reapply_incomplete tenant=${ACME} request=${REQUEST} context=ticketing remaining=2`); // the ticket and its message
    expect(lines.at(-1)).toBe('privacy_reapply_finished organizations=2 erasures=1 incomplete=1 failed=0');
    expect(await status()).toMatchObject({ toReapply: 1 });
  });

  it('does the other organizations when the register of one cannot be read, and never writes over it', async () => {
    await backup(GLOBEX);
    await catalog(GLOBEX);
    await erasedAfterTheBackup(GLOBEX, OTHER_REQUEST);
    const store = attachmentStoreOf(parseAttachmentsEnv(env), installation.tenantModels());
    await store.put(registerFileKeyOf(ACME), [Buffer.from('{"version":2}')], { contentType: 'application/json' });
    const puts = s3.puts.length;

    const { code, lines } = await reapply();

    expect(code).toBe(1);
    expect(lines).toEqual([
      `privacy_reapply_organization_failed tenant=${ACME} error=Error`,
      `privacy_reapply_organization tenant=${GLOBEX} erasures=1 incomplete=0`,
      'privacy_reapply_finished organizations=2 erasures=1 incomplete=0 failed=1',
    ]);
    expect(await everythingOf(GLOBEX)).not.toMatch(OF_ANA);
    expect(s3.puts.slice(puts).filter(({ key }) => key.includes(ACME))).toEqual([]);
  });

  it('does not touch the ticket somebody opened again while its erasure stopped, without any backup in between', async () => {
    await backup(ACME);
    await catalog(ACME);
    await installation.tenants.run(ACME, () =>
      register().note({ requestId: REQUEST, at: ERASED_AT, contactIds: [ANA], addresses: ['ana@acme.test'], erased: [HERS, OPEN], inCopy: [], kept: [], texts: [], traces: { imports: [], mails: [] } }),
    );
    await request(ACME, REQUEST, null);
    s3.reset(); // the copy is missing, which is what sends the operator here
    const before = await everythingOf(ACME);

    expect((await reapply()).code).toBe(0);
    expect(await everythingOf(ACME)).toBe(before);
    expect(await status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 0 });

    await databaseOf(ACME).collection('personal_data_requests').updateOne({}, { $set: { 'run.finishedAt': ERASED_AT } }); // it had finished: somebody restored only the tickets
    expect((await reapply()).code).toBe(0);
    expect(await everythingOf(ACME)).not.toMatch(OF_ANA);
  });

  it('erases whom the backup brought back when it was made while they waited for their erasure, and the register was put back in the database', async () => {
    env = { MONGODB_URI: env['MONGODB_URI'], ATTACHMENT_STORE: 'gridfs' }; // the register lived in what was replaced: scripts/restore.sh kept its collection aside
    await backup(ACME);
    await catalog(ACME);
    await request(ACME, REQUEST, null, null);
    await installation.tenants.run(ACME, () =>
      register().note({ requestId: REQUEST, at: ERASED_AT, contactIds: [ANA], addresses: ['ana@acme.test', 'copy@acme.test'], erased: [HERS, OPEN], inCopy: [], kept: [], texts: [], traces: { imports: [], mails: [] } }),
    );
    for (const name of ['files', 'chunks']) await db.connection.collection(`attachment_contents.${name}`).deleteMany({}); // its file is not in the backup
    expect(await status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 1 });

    expect((await reapply()).code).toBe(0);
    expect(await everythingOf(ACME)).not.toMatch(OF_ANA);
    expect(await status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 0 });
  });

  it('writes the copy that is missing outside the database', async () => {
    await installation.tenants.run(ACME, () => register().note({ requestId: REQUEST, at: ERASED_AT, contactIds: [ANA], addresses: [], erased: [], inCopy: [], kept: [], texts: [], traces: { imports: [], mails: [] } }));
    s3.reset(); // the file was lost
    expect(await status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 1 });
    expect((await reapply()).code).toBe(0);
    expect(await status()).toEqual({ erasures: 1, toReapply: 0, notCopied: 0 });
  });

  it.each([[['erase']], [['reapply', '--force']]])('refuses %j', async (args) => {
    expect(await reapply(...args)).toEqual({ code: 64, lines: ['privacy: usage: privacy reapply'] });
  });

  it('says that the database cannot be reached, without its address', async () => {
    env = { ...env, MONGODB_URI: 'mongodb://user:hunter2@127.0.0.1:1/tasuke', MONGODB_SERVER_SELECTION_TIMEOUT_MS: '500' };
    const { code, lines } = await reapply();
    expect(code).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^privacy_reapply_failed error=Cannot connect to MongoDB \(\w+/);
    expect(lines[0]).not.toMatch(/hunter2|127\.0\.0\.1/);
  });

  it('takes the register to the new store when the installation changes it', async () => {
    const inS3 = env;
    env = { MONGODB_URI: inS3['MONGODB_URI'], ATTACHMENT_STORE: 'gridfs' };
    await erasedAfterTheBackup(ACME, REQUEST);
    env = { ...inS3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' };
    const copy = async (...flags: string[]) => {
      const chunks: string[] = [];
      const code = await runAttachmentsCommand(['copy-store', ...flags], env, { write: (text) => chunks.push(text) }, [copyErasureRegister]);
      return { code, lines: chunks.join('').split('\n').filter((line) => line.includes('erasure_register')) };
    };

    expect(await copy('--verify')).toEqual({ code: 1, lines: [`erasure_register_missing tenant=${ACME} erasures=1`, 'erasure_register_verify_finished organizations=2 missing=1'] });
    expect(s3.keys()).toEqual([]);
    expect(await copy()).toEqual({ code: 0, lines: ['erasure_register_copy_finished organizations=2 missing=0'] });
    env = inS3; // the change ended: only the new store is asked
    expect(await status()).toEqual({ erasures: 1, toReapply: 1, notCopied: 0 });
  });
});
