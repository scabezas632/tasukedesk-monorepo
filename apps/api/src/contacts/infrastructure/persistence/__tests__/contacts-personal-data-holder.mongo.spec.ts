import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ErasureTarget } from '../../../../privacy/application/ports/personal-data-holder.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { ContactsPersonalDataHolder } from '../contacts-personal-data-holder.js';
import { PortalReturnSchema, PortalSessionSchema } from '../portal-session.schema.js';
import type { PortalReturnDoc, PortalSessionDoc } from '../portal-session.schema.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, EVA] = [idOf(1), idOf(2)];
const at = new Date('2027-02-01T10:00:00.000Z');
const later = new Date('2099-01-01T00:00:00.000Z');

/** ADR-0191 §4: the contact is deleted, with its identities and its incidents, and whoever is in a portal as the person is out of it. */
describe('ContactsPersonalDataHolder', () => {
  let db: TestDatabase;
  let models: { contacts: Model<ContactDoc>; sessions: Model<PortalSessionDoc>; returns: Model<PortalReturnDoc> };
  let recounted: string[];
  let holder: ContactsPersonalDataHolder;

  beforeAll(async () => {
    db = await openTestDatabase();
    models = {
      contacts: db.connection.model<ContactDoc>('Contact', ContactSchema),
      sessions: db.connection.model<PortalSessionDoc>('PortalSession', PortalSessionSchema),
      returns: db.connection.model<PortalReturnDoc>('PortalReturn', PortalReturnSchema),
    };
    await Promise.all([models.contacts.init(), models.sessions.init(), models.returns.init()]);
  });
  beforeEach(async () => {
    recounted = [];
    await Promise.all([models.contacts.deleteMany({}), models.sessions.deleteMany({}), models.returns.deleteMany({})]);
    holder = new ContactsPersonalDataHolder({
      contacts: scoped(models.contacts),
      sessions: scoped(models.sessions),
      returns: scoped(models.returns),
      suggestions: {
        execute: async ({ domain }) => {
          recounted.push(`${domain}: ${await models.contacts.countDocuments({ 'pii.emailDomain': domain })}`);
        },
      },
    });
  });
  afterAll(async () => {
    await db.close();
  });

  const tenantId = toBinary(TEST_TENANT_ID);
  const contact = (id: string, email: string) => models.contacts.collection.insertOne({ _id: toBinary(id), tenantId, version: 1, companyId: null, identities: [{ productId: toBinary(idOf(6)), externalUserId: email }], affectedBy: [{ bulletinId: toBinary(idOf(7)), at }], pii: { email, displayName: email, nameTokens: [], emailDomain: email.split('@')[1] } } as never);
  const session = (n: number, contactId: string) => models.sessions.collection.insertOne({ _id: toBinary(idOf(n)), tenantId, secretHash: `s${n}`, contactId: toBinary(contactId), expiresAt: later } as never);
  const returned = (token: string, email: string) => models.returns.collection.insertOne({ _id: token, tenantId, codeHash: `c-${token}`, taken: false, customer: { externalUserId: 'u1', email, displayName: 'Ana', companyScope: false }, purgeAt: later } as never);
  const target = (over: Partial<ErasureTarget> = {}): ErasureTarget => ({ contactIds: [ANA], addresses: ['ana@own-domain.test', 'copy@acme.test'], erased: [], inCopy: [], kept: [], texts: [], at, ...over });

  it('deletes the contact and what lets somebody in as the person, and nobody else', async () => {
    await contact(ANA, 'ana@own-domain.test');
    await contact(EVA, 'eva@acme.test');
    await session(21, ANA);
    await session(22, EVA);
    await returned('t1', 'ana@own-domain.test');
    await returned('t2', 'eva@acme.test');
    expect(await holder.remaining(target())).toBe(3);

    await holder.erase(target());

    expect((await models.contacts.collection.find({}).toArray()).map(({ _id }) => fromBinary(_id as never))).toEqual([EVA]);
    expect((await models.sessions.collection.find({}).toArray()).map(({ secretHash }) => secretHash as string)).toEqual(['s22']);
    const [hers, theirs] = await models.returns.collection.find({}).sort({ _id: 1 }).toArray();
    expect(hers).toMatchObject({ _id: 't1', taken: true }); // its token stays used, without saying whose it was
    expect(hers).not.toHaveProperty('customer');
    expect(theirs).toMatchObject({ taken: false, customer: { email: 'eva@acme.test' } });
    expect(await holder.remaining(target())).toBe(0);
  });

  it('leaves one that came back meanwhile when nobody asked for it (ADR-0191 §6)', async () => {
    await contact(ANA, 'ana@own-domain.test');
    await contact(EVA, 'eva@acme.test');
    const setActivity = (id: string, lastActivityAt: Date) => models.contacts.collection.updateOne({ _id: toBinary(id) }, { $set: { lastActivityAt } });
    await setActivity(ANA, new Date('2025-01-31T23:59:59.999Z'));
    await setActivity(EVA, new Date('2025-02-01T00:00:00.000Z'));
    await session(21, ANA);
    await session(22, EVA);
    await returned('t1', 'ana@own-domain.test');
    await returned('t2', 'eva@acme.test');
    const byPeriod = target({ contactIds: [ANA, EVA], addresses: ['ana@own-domain.test', 'eva@acme.test'], idleBefore: new Date('2025-02-01T00:00:00.000Z') });
    await holder.erase(byPeriod);
    expect((await models.contacts.collection.find({}).toArray()).map(({ _id }) => fromBinary(_id as never))).toEqual([EVA]);
    expect((await models.sessions.collection.find({}).toArray()).map(({ secretHash }) => secretHash as string)).toEqual(['s22']); // who came back stays signed in
    expect((await models.returns.collection.find({}).sort({ _id: 1 }).toArray()).map(({ taken }) => taken as boolean)).toEqual([true, false]);
    expect(await holder.remaining(byPeriod)).toBe(3); // so the run says that it did not finish with everybody
  });

  it('leaves one whose data were frozen meanwhile when nobody asked for it, and erases them when they ask (ADR-0191 §5)', async () => {
    await contact(ANA, 'ana@own-domain.test');
    await models.contacts.collection.updateOne({ _id: toBinary(ANA) }, { $set: { lastActivityAt: new Date('2025-01-01T00:00:00.000Z'), frozenAt: at } });
    await session(21, ANA);
    await holder.erase(target({ idleBefore: new Date('2025-02-01T00:00:00.000Z') }));
    expect([await models.contacts.countDocuments({}), await models.sessions.countDocuments({})]).toEqual([1, 1]);
    await holder.erase(target());
    expect([await models.contacts.countDocuments({}), await models.sessions.countDocuments({})]).toEqual([0, 0]);
  });

  it('counts again the domains of their addresses, once they are gone, so that none of them is suggested as a company', async () => {
    await contact(ANA, 'ana@own-domain.test');
    await contact(EVA, 'eva@acme.test');
    await holder.erase(target());
    expect(recounted.sort()).toEqual(['acme.test: 1', 'own-domain.test: 0']);
    await holder.erase(target()); // a run that died before this one finished counts them too
    expect(recounted).toHaveLength(4);
  });
});
