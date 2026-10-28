import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { satisfactionSurveyTenantId } from '../2026-10-28-001-satisfaction-survey-tenant-id.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const TENANT = toBinary('00000000-0000-7000-8000-0000000000a1');
const TICKET = toBinary('00000000-0000-7000-8000-0000000000e1');
const SURVEY = toBinary('00000000-0000-7000-8000-0000000000b1');

describe('migration 2026-10-28-001-satisfaction-survey-tenant-id', () => {
  let database: TestDatabase;
  let db: MigrationDb;

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await db.collection<Row>('satisfaction_surveys').deleteMany({});
    await db.collection<Row>('tickets').deleteMany({});
  });

  it('is registered after the automation notice migration', () => {
    expect(MIGRATIONS).toContain(satisfactionSurveyTenantId);
    expect(satisfactionSurveyTenantId.target).toBe('organization');
  });

  it('sets tenantId from the ticket and leaves surveys that already have one', async () => {
    await db.collection<Row>('tickets').insertOne({ _id: TICKET, tenantId: TENANT });
    await db.collection<Row>('satisfaction_surveys').insertMany([
      { _id: SURVEY, ticketId: TICKET, resolutionCycle: 1, version: 0 },
      { _id: toBinary('00000000-0000-7000-8000-0000000000b2'), ticketId: TICKET, tenantId: TENANT, resolutionCycle: 2, version: 0 },
    ]);
    await satisfactionSurveyTenantId.up(db, { tenantIds: [] });
    expect((await db.collection<Row>('satisfaction_surveys').findOne({ _id: SURVEY }))?.tenantId).toEqual(TENANT);
    expect((await db.collection<Row>('satisfaction_surveys').findOne({ _id: toBinary('00000000-0000-7000-8000-0000000000b2') }))?.tenantId).toEqual(TENANT);
  });

  it('uses the sole tenant of the location when the ticket row is missing', async () => {
    await db.collection<Row>('satisfaction_surveys').insertOne({ _id: SURVEY, ticketId: TICKET, resolutionCycle: 1, version: 0 });
    await satisfactionSurveyTenantId.up(db, { tenantIds: [TENANT] });
    expect((await db.collection<Row>('satisfaction_surveys').findOne({ _id: SURVEY }))?.tenantId).toEqual(TENANT);
  });
});
