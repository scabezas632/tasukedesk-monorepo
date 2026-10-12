import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { MIGRATIONS_COLLECTION } from '../../shared/infrastructure/migrations/migration-runner.js';
import { SystemClock } from '../../shared/infrastructure/system-clock.js';
import { DOCTOR_PROBES_COLLECTION, MongoDoctorDatabase } from '../mongo-doctor-database.js';

/** Against the replica set of the test run: what `doctor` reads and the probes it leaves nothing of. */
describe('MongoDoctorDatabase', () => {
  const dbName = `t_${randomUUID().replaceAll('-', '')}`;
  const tenantDatabase = `${dbName}_acme`;
  let uri: string;
  let database: MongoDoctorDatabase;
  let admin: mongoose.Connection;

  beforeAll(async () => {
    const base = new URL(inject('mongoUri'));
    base.pathname = `/${dbName}`;
    uri = base.toString();
    admin = await mongoose.createConnection(uri).asPromise();
    await admin.useDb(`${dbName}_directory`).collection('tenants').insertOne({ _id: randomUUID() as never, location: { kind: 'DATABASE', database: tenantDatabase } });
    await admin.useDb(`${dbName}_directory`).collection(MIGRATIONS_COLLECTION).insertOne({ _id: '2026-10-11-001-directory-baseline' as never, appliedAt: new Date() });
    database = new MongoDoctorDatabase(uri, { serverSelectionTimeoutMs: 5000, clock: new SystemClock() });
  });

  afterAll(async () => {
    await database.close();
    for (const name of [dbName, `${dbName}_directory`, tenantDatabase]) await admin.useDb(name).dropDatabase();
    await admin.close();
  });

  it('describes the server: version, replica set, round trip and its clock', async () => {
    const info = await database.serverInfo();

    expect(info.version).toMatch(/^\d+\.\d+/);
    expect(info.replicaSetName).toBeTruthy();
    expect(info.roundTripMs).toBeGreaterThanOrEqual(0);
    expect(Math.abs(info.serverTime.getTime() - info.localTime.getTime())).toBeLessThan(2000);
    expect(info.atlas).toBe(false);
  });

  it('starts and aborts a transaction, leaving no document behind', async () => {
    await database.tryTransaction();

    expect(await admin.collection(DOCTOR_PROBES_COLLECTION).countDocuments()).toBe(0);
  });

  it('lists the directory, the shared database and every database of its own a tenant lives in', async () => {
    expect(await database.databases()).toEqual([`${dbName}_directory`, dbName, tenantDatabase]);
  });

  it('writes, reads back and deletes a probe, then drops the empty probe collection', async () => {
    await database.probeWrite(dbName);

    const collections = (await admin.db?.listCollections({ name: DOCTOR_PROBES_COLLECTION }).toArray()) ?? [];
    expect(collections).toEqual([]);
  });

  it('counts the mailboxes of every organization database by status, and the messages that keep failing their intake', async () => {
    const mailbox = (status: string, mode = 'ACTIVE'): Record<string, unknown> => ({ _id: randomUUID(), status, mode });
    await admin.collection('support_mailboxes').insertMany([mailbox('CONNECTED'), mailbox('CONNECTED', 'READ_ONLY'), mailbox('DISCONNECTED')] as never[]);
    await admin.useDb(tenantDatabase).collection('support_mailboxes').insertMany([mailbox('NOT_CONNECTED')] as never[]);
    await admin.collection('email_intake_failures').insertMany([{ attempts: 5 }, { attempts: 2 }] as never[]);

    expect(await database.mailboxCounts()).toEqual({ connected: 2, notConnected: 1, disconnected: 1, readOnly: 1, failingMessages: 1 });
  });

  it('reads the id of the Gmail client saved from the panel, never its secret, and none before one is saved', async () => {
    expect(await database.storedGmailClientId()).toBeUndefined();
    await admin.useDb(`${dbName}_directory`).collection('installation_gmail_client').insertOne({ _id: 'gmail-oauth-client' as never, clientId: 'saved.apps.googleusercontent.com', clientSecret: 'sealed', updatedAt: new Date() });

    expect(await database.storedGmailClientId()).toBe('saved.apps.googleusercontent.com');
  });

  it('reads what every location recorded, by target', async () => {
    expect(await database.recordedMigrations()).toEqual([
      { location: 'DIRECTORY', target: 'directory', ids: ['2026-10-11-001-directory-baseline'] },
      { location: 'SHARED', target: 'organization', ids: [] },
      { location: `DATABASE:${tenantDatabase}`, target: 'organization', ids: [] },
    ]);
  });
});
