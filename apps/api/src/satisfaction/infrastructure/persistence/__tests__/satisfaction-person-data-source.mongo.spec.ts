import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { SatisfactionPersonDataSource } from '../satisfaction-person-data-source.js';
import { SatisfactionSurveySchema } from '../satisfaction-survey.schema.js';
import type { SatisfactionSurveyDoc } from '../satisfaction-survey.schema.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, ANA_TOO, EVA, FIRST, SECOND, OTHERS, AGENT] = [1, 2, 3, 11, 12, 13, 14].map(idOf) as [string, string, string, string, string, string, string];
const day = (n: number): Date => new Date(Date.UTC(2027, 0, n));

/** ADR-0191 §3: their surveys, with what they answered, and nothing of the team. */
describe('SatisfactionPersonDataSource', () => {
  let db: TestDatabase;
  let model: Model<SatisfactionSurveyDoc>;
  let source: SatisfactionPersonDataSource;
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SatisfactionSurveyDoc>('SatisfactionSurvey', SatisfactionSurveySchema);
    await model.init();
    source = new SatisfactionPersonDataSource(scoped(model));
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const survey = (ticketId: string, contactId: string, over: Record<string, unknown> = {}, tenantId = TEST_TENANT_ID) =>
    model.collection.insertOne({
      ...{ version: 1, resolutionCycle: 1, scale: 'ONE_TO_FIVE', sentAt: day(1), ratedAt: null, rating: null, reasons: [], pii: { comment: null } },
      ...{ assigneeId: toBinary(AGENT), ownerTeamId: toBinary(AGENT), ...over },
      ...{ _id: toBinary(idOf((next += 1))), tenantId: toBinary(tenantId), ticketId: toBinary(ticketId), contactId: toBinary(contactId) },
    } as never);

  it('tells the surveys of the person that left, the oldest first, and of nobody else', async () => {
    await survey(SECOND, ANA_TOO, { sentAt: day(3) });
    await survey(FIRST, ANA, { ratedAt: day(2), rating: 2, reasons: [{ id: toBinary(AGENT), text: 'Too slow' }], pii: { comment: 'I waited' } });
    await survey(OTHERS, EVA, { pii: { comment: 'Hers' } });
    await survey(OTHERS, ANA, { sentAt: null, resolutionCycle: 2 });
    await survey(OTHERS, ANA, { resolutionCycle: 3 }, OTHER_TENANT_ID);

    expect(await source.read([ANA, ANA_TOO])).toStrictEqual([
      { ticketId: FIRST, sentAt: day(1), answeredAt: day(2), rating: '2/5', reasons: ['Too slow'], comment: 'I waited' },
      { ticketId: SECOND, sentAt: day(3), answeredAt: null, rating: null, reasons: [], comment: null },
    ]);
  });

  it('says a rating against the best of its scale', async () => {
    await survey(FIRST, ANA, { scale: 'THUMBS', rating: 0, ratedAt: day(2) });
    await survey(SECOND, ANA, { scale: 'ONE_TO_THREE', rating: 3, ratedAt: day(2), sentAt: day(2) });
    expect((await source.read([ANA])).map(({ rating }) => rating)).toEqual(['0/1', '3/3']);
  });
});
