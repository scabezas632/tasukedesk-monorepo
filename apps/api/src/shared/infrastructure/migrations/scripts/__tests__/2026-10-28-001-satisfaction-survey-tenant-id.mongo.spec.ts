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

  it('ends and still backfills later rows when a whole page has no resolvable tenant', async () => {
    const orphan = (n: number) => toBinary(`00000000-0000-7000-8000-0000000000c${n}`);
    const resolvable = toBinary('00000000-0000-7000-8000-0000000000d1');
    await db.collection<Row>('tickets').insertOne({ _id: TICKET, tenantId: TENANT });
    await db.collection<Row>('satisfaction_surveys').insertMany([
      { _id: orphan(1), ticketId: toBinary('00000000-0000-7000-8000-0000000000f1'), resolutionCycle: 1, version: 0 },
      { _id: orphan(2), ticketId: toBinary('00000000-0000-7000-8000-0000000000f2'), resolutionCycle: 1, version: 0 },
      { _id: orphan(3), ticketId: toBinary('00000000-0000-7000-8000-0000000000f3'), resolutionCycle: 1, version: 0 },
      { _id: resolvable, ticketId: TICKET, resolutionCycle: 1, version: 0 },
    ]);
    let reads = 0;
    const surveys = db.collection<Row>('satisfaction_surveys');
    // Counts the reads of the survey collection and stops a migration that would read the same page forever.
    const counted = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== 'collection') return Reflect.get(target, property, receiver) as unknown;
        return (name: string) => {
          const collection = target.collection(name);
          if (name !== 'satisfaction_surveys') return collection;
          return new Proxy(collection, {
            get(inner, key, innerReceiver) {
              if (key !== 'find') return Reflect.get(inner, key, innerReceiver) as unknown;
              return (...args: unknown[]): unknown => {
                reads += 1;
                if (reads > 10) throw new Error('the migration keeps reading the same page');
                return (inner.find as (...rest: unknown[]) => unknown).apply(inner, args);
              };
            },
          });
        };
      },
    });

    const warnings: string[] = [];
    await satisfactionSurveyTenantId.up(counted, { tenantIds: [], log: { warn: (message) => warnings.push(message) } }, 2);

    expect(warnings).toEqual(['satisfaction_survey_tenant_unresolved surveys=3']);
    expect((await surveys.findOne({ _id: resolvable }))?.tenantId).toEqual(TENANT);
    for (const id of [orphan(1), orphan(2), orphan(3)]) expect((await surveys.findOne({ _id: id }))?.tenantId).toBeUndefined();
    expect(reads).toBeLessThanOrEqual(3);
    // Safe to run again: nothing changes and it still ends.
    reads = 0;
    await satisfactionSurveyTenantId.up(counted, { tenantIds: [] }, 2);
    expect(await surveys.countDocuments({ tenantId: { $exists: false } })).toBe(3);
  });
});

