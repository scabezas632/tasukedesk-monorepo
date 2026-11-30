import { linearEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeWorkflowDirectory, slaKeeper } from '../../../../../test/fakes/fake-ticketing-ports.js';
import {
  FakeLinearAccessTokens,
  FakeLinearAgentDirectory,
  FakeLinearComments,
  FakeLinearTicketStatuses,
  FakeLinearUsers,
  InMemoryLinearConnectionRepository,
  InMemoryLinearProductLinkRepository,
  InMemoryLinearTicketIssueRepository,
} from '../../../../../test/fakes/in-memory-linear.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../../shared/application/secret-sealer.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { None } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import type { AddInternalNote } from '../../../../ticketing/application/add-internal-note.js';
import { TicketAccessPolicy } from '../../../../ticketing/application/ticket-access.policy.js';
import { TransitionTicket } from '../../../../ticketing/application/transition-ticket.js';
import { Ticket } from '../../../../ticketing/domain/ticket.js';
import { TicketNumber } from '../../../../ticketing/domain/ticket-number.js';
import { MongoTicketRepository } from '../../../../ticketing/infrastructure/persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import type { TicketDoc } from '../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import { ApplyLinearIssueState } from '../../../application/apply-linear-issue-state.js';
import type { LinearIssueChange } from '../../../application/linear-webhook-events.js';
import { linearIssueStateChangeKey } from '../../../application/ports/linear-issue-state-changes.js';
import { LinearConnection } from '../../../domain/linear-connection.js';
import { LinearProductLink } from '../../../domain/linear-product-link.js';
import { LinearTicketIssue } from '../../../domain/linear-ticket-issue.js';
import { TicketingLinearTicketTransitions } from '../../ticketing-linear-ticket-transitions.js';
import { LINEAR_ISSUE_STATE_CHANGE_MODEL, LinearIssueStateChangeSchema, MongoLinearIssueStateChanges } from '../mongo-linear-issue-state-changes.js';
import type { LinearIssueStateChangeDoc } from '../mongo-linear-issue-state-changes.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OPEN = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const IN_PROGRESS = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e02';
const DONE = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03';
const UPDATED_AT = '2026-11-29T12:00:00.000Z';
const change: LinearIssueChange = { kind: 'ISSUE', action: 'update', issueId: ISSUE, teamId: 'team-1', stateId: DONE, stateType: 'completed', previousStateId: IN_PROGRESS, updatedAt: UPDATED_AT, changedAt: null, actor: { kind: 'APP' } };

/**
 * ADR-0124 §6 on the real replica set, with the real `TransitionTicket` and Mongo stores: the move of the ticket and the record of the change are ONE
 * transaction. A run that loses the race on the change's key (another run recorded it first) rolls its move back, so the ticket is never left moved
 * without its record (a retry would move it again) and no event of the move is published.
 */
describe('a Linear state change and its record in one transaction (ApplyLinearIssueState, TransitionTicket, MongoDB)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let changeDocs: Model<LinearIssueStateChangeDoc>;
  let changes: MongoLinearIssueStateChanges;
  let apply: ApplyLinearIssueState;
  let ticketId: string;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    changeDocs = db.connection.model<LinearIssueStateChangeDoc>(LINEAR_ISSUE_STATE_CHANGE_MODEL, LinearIssueStateChangeSchema);
    await Promise.all([tickets.init(), outbox.init(), changeDocs.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({}), changeDocs.deleteMany({})]);
    const clock = new FakeClock(new Date('2026-11-29T12:00:05.000Z'));
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...ticketingEventSchemas, ...linearEventSchemas })) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection); // ONE runner, as UNIT_OF_WORK is one provider of the app
    const ticketRepository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)));
    const workflows = new FakeWorkflowDirectory();
    workflows.add({ productId: PRODUCT, version: 1, from: OPEN, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    const transitionTicket = new TransitionTicket(ticketRepository, workflows, new FakeOpenEscalationsReader(), new TicketAccessPolicy(), unitOfWork, contexts, slaKeeper(), new InMemoryTicketDependencyRepository());
    const addInternalNote: Pick<AddInternalNote, 'execute'> = { execute: () => Promise.reject(new Error('not used here')) };

    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: OPEN,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: system.nextId(),
          firstMessageBody: 'My VPN drops',
        },
        system,
      ),
    );
    expectOk(await ticketRepository.save(opened));
    ticketId = opened.id;
    await outbox.deleteMany({});

    const connections = new InMemoryLinearConnectionRepository();
    const sealed = (value: string) => value as SealedSecret;
    expectOk(
      await connections.save(
        expectOk(LinearConnection.connect({ workspace: { id: WORKSPACE, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-30T12:00:00.000Z') } }, system)),
      ),
    );
    const links = new InMemoryLinearProductLinkRepository();
    const settings = {
      workspaceId: WORKSPACE,
      team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
      project: null,
      commentMode: 'INTERNAL_NOTE' as const,
      content: { publicMessages: false, internalNotes: false },
      statusesFromLinear: [{ linearStateId: DONE, statusId: SOLVED }],
      statusesToLinear: [],
    };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, system))));
    const ticketIssues = new InMemoryLinearTicketIssueRepository();
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId: WORKSPACE, teamId: 'team-1', projectId: null } }, system));
    expectOk(issue.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, system));
    expectOk(await ticketIssues.save(issue));

    changes = new MongoLinearIssueStateChanges(scoped(changeDocs));
    apply = new ApplyLinearIssueState({
      accessTokens: new FakeLinearAccessTokens(),
      connections,
      links,
      ticketIssues,
      tickets: new FakeLinearTicketStatuses().with({ ticketId, productId: PRODUCT, statusId: OPEN }),
      changes,
      users: new FakeLinearUsers(),
      agents: new FakeLinearAgentDirectory(),
      transitions: new TicketingLinearTicketTransitions({ transitionTicket, addInternalNote }),
      comments: new FakeLinearComments(),
      unitOfWork,
      clock,
      derivedId: (purpose) => (purpose === 'NOTE' ? '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d' : '7a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d'),
    });
  });

  const stored = () => tickets.collection.findOne({ _id: new mongo.UUID(ticketId) } as never) as Promise<Record<string, unknown>>;
  const receive = () => apply.execute({ tenantId: TEST_TENANT_ID, workspaceId: WORKSPACE, deliveryId: 'd-1', change });

  it('commits the move, its event and the record of the change together', async () => {
    expect(expectOk(await receive())).toEqual({ kind: 'APPLIED', toStatusId: SOLVED, by: 'INTEGRATION' });

    expect(await stored()).toMatchObject({ version: 2, state: 'PRODUCT', statusCategory: 'SOLVED' });
    expect((await outbox.find().lean()).map((row) => row.type)).toEqual(['ticketing.ticket-status-changed']);
    expect(await changeDocs.countDocuments({})).toBe(1);
  });

  it('rolls the move back when a concurrent run recorded the same change first: the ticket stays, no event, the winner kept', async () => {
    const key = linearIssueStateChangeKey(ISSUE, UPDATED_AT, null, IN_PROGRESS, DONE);
    expectOk(await changes.record({ key, ticketId, linearIssueId: ISSUE, linearStateId: DONE, outcome: 'APPLIED', recordedAt: new Date('2026-11-29T12:00:04.000Z') }));
    changes.find = () => Promise.resolve(None); // this run read before the winner's record landed (a race the unique index settles)
    const before = await stored();

    const lost = expectErr(await receive(), ConcurrencyError);

    expect(lost.message).toContain(key);
    expect(await stored()).toEqual(before);
    expect(before).toMatchObject({ version: 1 });
    expect(await outbox.countDocuments({})).toBe(0);
    expect(await changeDocs.countDocuments({})).toBe(1);
  });
});
