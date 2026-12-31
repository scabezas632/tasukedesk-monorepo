import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ErasureTarget } from '../../../../privacy/application/ports/personal-data-holder.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EscalationSchema } from '../escalation.schema.js';
import type { EscalationDoc } from '../escalation.schema.js';
import { EscalationsPersonalDataHolder } from '../escalations-personal-data-holder.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, EVA, AGENT, TEAM, COMPANY, HERS, COPY, OTHERS] = [1, 2, 3, 4, 5, 11, 12, 13].map(idOf) as [string, string, string, string, string, string, string, string];
const NOBODY = idOf(0);
const at = new Date('2027-02-01T10:00:00.000Z');

/** ADR-0191 §4: an escalation of a ticket of the person loses every text and keeps its team, its times and its outcome. */
describe('EscalationsPersonalDataHolder', () => {
  let db: TestDatabase;
  let model: Model<EscalationDoc>;
  let holder: EscalationsPersonalDataHolder;
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<EscalationDoc>('Escalation', EscalationSchema);
    await model.init();
    holder = new EscalationsPersonalDataHolder(scoped(model));
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const windowOf = (ticketId: string, contactId: string) => ({ ticketId: toBinary(ticketId), windowKey: toBinary(idOf(50)), contactId: toBinary(contactId), companyId: toBinary(COMPANY) });
  const escalation = async (windows: ReadonlyArray<ReturnType<typeof windowOf>>): Promise<string> => {
    next += 1;
    const id = idOf(next);
    await model.collection.insertOne({
      _id: toBinary(id), tenantId: toBinary(TEST_TENANT_ID), version: 5, productId: toBinary(idOf(6)), ownerTeamId: toBinary(TEAM), ticketIds: windows.map(({ ticketId }) => ticketId), windows, state: 'RESOLVED', teamId: toBinary(TEAM),
      openedBy: toBinary(AGENT), openedAt: at, levelSlaDueKey: at,
      legs: [{ teamId: toBinary(TEAM), level: 2, startedAt: at, takenBy: toBinary(AGENT), takenAt: at, pii: { reason: 'Ana again' } }],
      informationRequests: [
        { id: toBinary(idOf(61)), askedBy: toBinary(AGENT), askedAt: at, answeredBy: toBinary(AGENT), answeredAt: at, pii: { question: 'Which Ana?', answer: 'Ana Perez' } },
        { id: toBinary(idOf(62)), askedBy: toBinary(AGENT), askedAt: at, answeredBy: null, answeredAt: null, pii: { question: 'Is it Ana?', answer: null } },
      ],
      notes: [{ id: toBinary(idOf(63)), authorId: toBinary(AGENT), createdAt: at, pii: { body: 'Ana called' } }],
      closure: { kind: 'RESOLVED', by: toBinary(AGENT), at, pii: { text: 'Ana can sign in' } },
      pii: { reason: 'Ana cannot sign in', summary: 'Ana Perez' },
      firstTicket: { ticketId: windows[0]!.ticketId, version: 1, priorityRank: 1, pii: { subject: 'Ana cannot sign in' } },
    } as never);
    return id;
  };
  const stored = async (id: string): Promise<EscalationDoc> => (await model.collection.findOne({ _id: toBinary(id) } as never)) as unknown as EscalationDoc;
  const everything = async (): Promise<string> => JSON.stringify(await model.collection.find({}).toArray());
  const target = (over: Partial<ErasureTarget>): ErasureTarget => ({ contactIds: [ANA], addresses: [], erased: [], inCopy: [], kept: [], texts: [], at, ...over });

  it('empties the one opened for a ticket of the person, and keeps who did it, when and how it ended', async () => {
    const id = await escalation([windowOf(HERS, ANA)]);
    expect(await holder.remaining(target({ erased: [HERS] }))).toBe(1);
    await holder.erase(target({ erased: [HERS] }));
    expect(await everything()).not.toMatch(/ana/i);
    const doc = await stored(id);
    expect(doc).toMatchObject({
      version: 6, state: 'RESOLVED', openedAt: at, pii: { reason: '', summary: '' }, legs: [{ level: 2, startedAt: at, takenAt: at, pii: { reason: null } }], notes: [{ createdAt: at, pii: { body: '' } }],
      informationRequests: [{ answeredAt: at, pii: { question: '', answer: '' } }, { answeredAt: null, pii: { question: '', answer: null } }], closure: { kind: 'RESOLVED', at, pii: { text: '' } }, firstTicket: { priorityRank: 1, pii: { subject: null } },
    });
    expect([doc.teamId, doc.openedBy, doc.windows[0]!.contactId!].map(fromBinary)).toEqual([TEAM, AGENT, NOBODY]);
    expect(doc.windows[0]!.companyId).toBeNull();
    expect(await holder.remaining(target({ erased: [HERS] }))).toBe(0);
    await holder.erase(target({ erased: [HERS] }));
    expect((await stored(id)).version).toBe(6); // said again, it writes nothing
  });

  it('keeps the texts of the one opened for somebody else, and takes the person out of it', async () => {
    const id = await escalation([windowOf(OTHERS, EVA), windowOf(HERS, ANA)]);
    await holder.erase(target({ erased: [HERS] }));
    const doc = await stored(id);
    expect(doc).toMatchObject({ version: 6, pii: { reason: 'Ana cannot sign in' }, notes: [{ pii: { body: 'Ana called' } }] });
    expect(doc.windows.map((entry) => fromBinary(entry.contactId!))).toEqual([EVA, NOBODY]);
    expect(doc.windows.map((entry) => entry.companyId === null)).toEqual([false, true]);
    expect(await holder.remaining(target({ erased: [HERS] }))).toBe(0);
  });

  it('empties the one of a copy of their ticket, whoever its customer is', async () => {
    await escalation([windowOf(COPY, EVA)]);
    await holder.erase(target({ erased: [COPY] }));
    expect(await everything()).not.toMatch(/ana/i);
  });

  it('does not touch the one of a ticket that is kept, nor count it', async () => {
    const id = await escalation([windowOf(HERS, ANA)]);
    await holder.erase(target({ kept: [HERS] }));
    expect((await stored(id)).version).toBe(5);
    expect(await holder.remaining(target({ kept: [HERS] }))).toBe(0);
    expect(await holder.remaining(target({}))).toBe(1); // not kept nor erased: somebody has to look
  });

  it('leaves alone an escalation stored before the customer of its tickets was kept', async () => {
    const { ticketId, windowKey } = windowOf(HERS, ANA);
    const id = await escalation([{ ticketId, windowKey } as never]);
    await holder.erase(target({ erased: [HERS] }));
    expect((await stored(id)).windows[0]).not.toHaveProperty('contactId');
    expect(await holder.remaining(target({ erased: [HERS] }))).toBe(0);
  });
});
