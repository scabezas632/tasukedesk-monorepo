import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { LinearExternalCopies } from '../linear-external-copies.js';
import { LinearTicketIssueSchema } from '../linear-ticket-issue.schema.js';
import type { LinearTicketIssueDoc } from '../linear-ticket-issue.schema.js';

const [ONE, TWO, THREE] = [1, 2, 3].map((n) => `00000000-0000-7000-8000-0000000000c${n}`) as [string, string, string];

/** ADR-0191 §7: the issues of Linear that say what a ticket says. */
describe('LinearExternalCopies', () => {
  let db: TestDatabase;
  let copies: LinearExternalCopies;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<LinearTicketIssueDoc>('LinearTicketIssue', LinearTicketIssueSchema);
    await model.init();
    copies = new LinearExternalCopies(scoped(model));
    const tenantId = toBinary(TEST_TENANT_ID);
    await model.collection.insertMany([
      { _id: toBinary('00000000-0000-7000-8000-0000000000d1'), tenantId, ticketId: toBinary(ONE), linearIssueId: 'a', identifier: 'TEC-7', url: 'https://linear.example.test/TEC-7', status: 'DETACHED' },
      { _id: toBinary('00000000-0000-7000-8000-0000000000d2'), tenantId, ticketId: toBinary(TWO), linearIssueId: 'b', status: 'PENDING' },
      { _id: toBinary('00000000-0000-7000-8000-0000000000d3'), tenantId, ticketId: toBinary(THREE), linearIssueId: 'c', status: 'CREATED' },
    ] as never);
  });
  afterAll(async () => {
    await db.close();
  });

  it('counts the issue of each ticket, the one that is not in step any more and the one Linear may have included', async () => {
    const found = [...(await copies.copiesOf([ONE, TWO]))].sort((a, b) => a.ticketId.localeCompare(b.ticketId));
    expect(found).toEqual([
      { ticketId: ONE, place: 'TEC-7', url: 'https://linear.example.test/TEC-7', trace: null },
      { ticketId: TWO, place: null, url: null, trace: null },
    ]);
    expect(await copies.copiesOf([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => copies.copiesOf([ONE, TWO]))).toEqual([]);
  });
});
