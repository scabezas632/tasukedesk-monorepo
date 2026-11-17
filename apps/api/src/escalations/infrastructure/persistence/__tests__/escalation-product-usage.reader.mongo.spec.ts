import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { ERASED_PRODUCT, KEPT_PRODUCT } from '../../../../../test/support/product-erasure.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EscalationProductUsageReader } from '../escalation-product-usage.reader.js';
import { EscalationSchema } from '../escalation.schema.js';
import type { EscalationDoc } from '../escalation.schema.js';

const TEAM_OF_ERASED = '00000000-0000-7000-8000-00000000e1a1';
const OTHER_TEAM = '00000000-0000-7000-8000-00000000e1b1';
let next = 0;
const id = () => toBinary(`00000000-0000-7000-8000-${(++next).toString(16).padStart(12, '0')}`);

/** ADR-0115 §3: the escalations that relate a product block its delete: of its tickets, or reaching one of its teams in any leg. */
describe('EscalationProductUsageReader (the escalations that relate a product)', () => {
  let db: TestDatabase;
  let reader: EscalationProductUsageReader;
  const insert = (tenantId: string, productId: string, legTeams: string[]) =>
    db.connection.collection('escalations').insertOne({ _id: id(), tenantId: toBinary(tenantId), productId: toBinary(productId), teamId: toBinary(legTeams.at(-1) ?? OTHER_TEAM), legs: legTeams.map((teamId) => ({ teamId: toBinary(teamId) })) } as never);
  const count = (limit = 10) => inTenant(TEST_TENANT_ID, () => reader.countRelating(ERASED_PRODUCT, [TEAM_OF_ERASED], limit));

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<EscalationDoc>('Escalation', EscalationSchema);
    await model.init();
    reader = new EscalationProductUsageReader(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('escalations').deleteMany({});
  });

  it('counts none when no escalation of the tenant relates the product', async () => {
    await insert(TEST_TENANT_ID, KEPT_PRODUCT, [OTHER_TEAM]);
    await insert(OTHER_TENANT_ID, ERASED_PRODUCT, [TEAM_OF_ERASED]);
    expect(await count()).toBe(0);
  });

  it('counts an escalation of a ticket of the product, and one of another product that reached one of its teams in a past leg', async () => {
    await insert(TEST_TENANT_ID, ERASED_PRODUCT, [OTHER_TEAM]);
    await insert(TEST_TENANT_ID, KEPT_PRODUCT, [TEAM_OF_ERASED, OTHER_TEAM]);
    expect(await count()).toBe(2);
    expect(await count(1)).toBe(1);
    expect(await inTenant(TEST_TENANT_ID, () => reader.countRelating('nope', [], 10))).toBe(0);
  });

  it('has an index for the teams of every leg', async () => {
    const indexes = await db.connection.collection('escalations').indexes();
    expect(indexes.map((index) => index.key)).toContainEqual({ tenantId: 1, 'legs.teamId': 1 });
  });
});
