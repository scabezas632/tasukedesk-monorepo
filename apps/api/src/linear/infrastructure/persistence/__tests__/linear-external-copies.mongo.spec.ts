import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { RemoveLinearCopyCommand } from '../../../application/remove-linear-copy.js';
import { LinearCommentLinkSchema } from '../linear-comment-link.schema.js';
import type { LinearCommentLinkDoc } from '../linear-comment-link.schema.js';
import { LinearExternalCopies } from '../linear-external-copies.js';
import { MongoLinearCommentLinkRepository } from '../mongo-linear-comment-link.repository.js';
import { LinearTicketIssueSchema } from '../linear-ticket-issue.schema.js';
import type { LinearTicketIssueDoc } from '../linear-ticket-issue.schema.js';

const [ONE, TWO, THREE, GONE] = [1, 2, 3, 4].map((n) => `00000000-0000-7000-8000-0000000000c${n}`) as [string, string, string, string];

/** ADR-0191 §7: the issues of Linear that say what a ticket says. */
describe('LinearExternalCopies', () => {
  let db: TestDatabase;
  let copies: LinearExternalCopies;
  const removals: RemoveLinearCopyCommand[] = [];
  const WORKSPACE = 'workspace-1';
  const comment = (n: number) => `6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9${n}`;
  const message = (n: number) => `00000000-0000-7000-8000-0000000000f${n}`;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<LinearTicketIssueDoc>('LinearTicketIssue', LinearTicketIssueSchema);
    const links = db.connection.model<LinearCommentLinkDoc>('LinearCommentLink', LinearCommentLinkSchema);
    await model.init();
    await links.init();
    copies = new LinearExternalCopies({
      issues: scoped(model),
      commentLinks: new MongoLinearCommentLinkRepository(scoped(links), undefined as never),
      messages: { findByTicket: () => Promise.resolve([8, 1].map((n) => ({ id: message(n) }) as never)) },
      tickets: { findById: (id) => Promise.resolve(id === GONE ? None : Some({ toSnapshot: () => ({ number: `TI-${id.slice(-1)}` }) } as never)) },
      remove: {
        execute: (command) => {
          removals.push(command);
          return Promise.resolve({ kind: 'REMOVED', peopleWrote: false });
        },
      },
    });
    const tenantId = toBinary(TEST_TENANT_ID);
    const issue = (n: number, ticketId: string, linearIssueId: string, status: string, extra: Record<string, unknown> = {}) => ({ _id: toBinary(`00000000-0000-7000-8000-0000000000d${n}`), tenantId, ticketId: toBinary(ticketId), workspaceId: WORKSPACE, linearIssueId, status, ...extra });
    await model.collection.insertMany([
      issue(1, ONE, 'a', 'DETACHED', { identifier: 'TEC-7', url: 'https://linear.example.test/TEC-7' }),
      issue(2, TWO, 'b', 'PENDING'),
      issue(3, THREE, 'c', 'CREATED'),
      issue(4, GONE, 'd', 'REMOVED'),
    ] as never);
    const link = (n: number, ticketId: string, linearIssueId: string, origin = 'TASUKE') => ({ _id: toBinary(`00000000-0000-7000-8000-0000000000e${n}`), tenantId, ticketId: toBinary(ticketId), messageId: toBinary(message(n)), origin, linearIssueId, linearCommentId: comment(n) });
    await links.collection.insertMany([link(1, ONE, 'a'), link(2, ONE, 'a'), link(3, ONE, 'a', 'LINEAR'), link(4, THREE, 'c')] as never);
  });
  afterAll(async () => {
    await db.close();
  });

  it('counts the issue of each ticket, the one that is not in step any more and the one Linear may have included, with ids only to find it later', async () => {
    const found = [...(await copies.copiesOf([ONE, TWO, GONE]))].sort((a, b) => a.ticketId.localeCompare(b.ticketId));
    expect(found).toEqual([
      { ticketId: ONE, place: 'TEC-7', url: 'https://linear.example.test/TEC-7', trace: { ticketId: ONE, issueId: 'a', workspaceId: WORKSPACE, created: 'YES', number: 'TI-1' } },
      { ticketId: TWO, place: null, url: null, trace: { ticketId: TWO, issueId: 'b', workspaceId: WORKSPACE, number: 'TI-2' } },
    ]);
    expect(await copies.copiesOf([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => copies.copiesOf([ONE, TWO]))).toEqual([]);
  });

  it('of some messages, counts only the comments Tasuke posted of them, and none when there is none', async () => {
    const found = await copies.copiesOfTexts([{ ticketId: ONE, messageIds: [message(1), message(3)] }, { ticketId: THREE, messageIds: [message(9)] }]);

    expect(found).toEqual([{ ticketId: ONE, place: 'TEC-7', url: 'https://linear.example.test/TEC-7', trace: { ticketId: ONE, issueId: 'a', workspaceId: WORKSPACE, created: 'YES', commentIds: [comment(1)] } }]);
    expect(await copies.copiesOfTexts([{ ticketId: TWO, messageIds: [message(1)] }])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => copies.copiesOfTexts([{ ticketId: ONE, messageIds: [message(1)] }]))).toEqual([]);
  });

  it('leaves to a person the issue whose description repeats one of those messages, besides the comments it can remove', async () => {
    const issue = { ticketId: ONE, place: 'TEC-7', url: 'https://linear.example.test/TEC-7' };

    expect(await copies.copiesOfTexts([{ ticketId: ONE, messageIds: [message(8), message(1)] }])).toEqual([
      { ...issue, trace: null },
      { ...issue, trace: { ticketId: ONE, issueId: 'a', workspaceId: WORKSPACE, created: 'YES', commentIds: [comment(1)] } },
    ]);
    expect(await copies.copiesOfTexts([{ ticketId: TWO, messageIds: [message(8)] }])).toEqual([{ ticketId: TWO, place: null, url: null, trace: null }]);
  });

  it('hands the trace it wrote to what removes it, in the organization of the work, and refuses one it did not write', async () => {
    const [found] = await copies.copiesOf([TWO]);

    expect(await copies.remove(found?.trace ?? {}, { deleteIssue: true })).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(removals).toEqual([{ tenantId: TEST_TENANT_ID, trace: found?.trace, deleteIssue: true }]);
    await expect(copies.remove({}, { deleteIssue: false })).rejects.toThrow();
  });
});
