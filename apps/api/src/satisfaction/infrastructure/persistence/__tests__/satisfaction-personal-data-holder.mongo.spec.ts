import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ErasureTarget } from '../../../../privacy/application/ports/personal-data-holder.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { SatisfactionPersonalDataHolder } from '../satisfaction-personal-data-holder.js';
import { SatisfactionSurveySchema } from '../satisfaction-survey.schema.js';
import type { SatisfactionSurveyDoc } from '../satisfaction-survey.schema.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, EVA, HERS, COPY, OTHERS] = [1, 2, 11, 12, 13].map(idOf) as [string, string, string, string, string];
const at = new Date('2027-02-01T10:00:00.000Z');
const expiresAt = new Date('2027-02-20T10:00:00.000Z');

/** ADR-0191 §4: the comment of a survey is erased and its rating stays, of nobody. */
describe('SatisfactionPersonalDataHolder', () => {
  let db: TestDatabase;
  let model: Model<SatisfactionSurveyDoc>;
  let holder: SatisfactionPersonalDataHolder;
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SatisfactionSurveyDoc>('SatisfactionSurvey', SatisfactionSurveySchema);
    await model.init();
    holder = new SatisfactionPersonalDataHolder(scoped(model));
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const survey = async (ticketId: string, contactId: string, over: Record<string, unknown> = {}): Promise<string> => {
    next += 1;
    const id = idOf(next);
    const doc = { version: 2, ticketId, contactId, resolutionCycle: 1, rating: 2, ratedAt: at, expiresAt, pii: { comment: 'I am Ana' }, ...over };
    await model.collection.insertOne({ ...doc, _id: toBinary(id), tenantId: toBinary(TEST_TENANT_ID), productId: toBinary(idOf(6)), ticketId: toBinary(ticketId), contactId: toBinary(contactId) } as never);
    return id;
  };
  const stored = async (id: string): Promise<SatisfactionSurveyDoc> => (await model.collection.findOne({ _id: toBinary(id) } as never)) as unknown as SatisfactionSurveyDoc;
  const target = (over: Partial<ErasureTarget>): ErasureTarget => ({ contactIds: [ANA], addresses: [], erased: [], inCopy: [], kept: [], texts: [], at, ...over });

  it('keeps the rating without the comment nor the person, and takes no other answer', async () => {
    const ids = [await survey(HERS, ANA), await survey(COPY, EVA), await survey(OTHERS, ANA, { pii: { comment: null } })];
    const reach = target({ erased: [HERS, COPY] });
    expect(await holder.remaining(reach)).toBe(3);
    await holder.erase(reach);
    for (const id of ids) {
      const doc = await stored(id);
      expect(doc).toMatchObject({ version: 3, rating: 2, ratedAt: at, expiresAt: at, pii: { comment: null } });
      expect(fromBinary(doc.contactId)).toBe(idOf(0));
    }
    expect(await holder.remaining(reach)).toBe(0);
    await holder.erase(reach);
    expect((await stored(ids[0]!)).version).toBe(3);
  });

  it('does not open again one that had ended nor give an end to one that never left', async () => {
    const before = new Date('2027-01-01T00:00:00.000Z');
    const [ended, unsent] = [await survey(HERS, ANA, { expiresAt: before }), await survey(COPY, ANA, { expiresAt: null })];
    await holder.erase(target({ erased: [HERS, COPY] }));
    expect([(await stored(ended)).expiresAt, (await stored(unsent)).expiresAt]).toEqual([before, null]);
  });

  it('leaves those of somebody else and of a ticket that is kept', async () => {
    const [others, kept] = [await survey(OTHERS, EVA), await survey(HERS, ANA)];
    await holder.erase(target({ kept: [HERS] }));
    expect([(await stored(others)).version, (await stored(kept)).version]).toEqual([2, 2]);
    expect(await holder.remaining(target({ kept: [HERS] }))).toBe(0);
  });
});
