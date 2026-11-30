import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompleteLinearConnection, StartLinearConnection } from '../src/linear/application/linear-connection.js';
import { ConfigureLinearProductLink } from '../src/linear/application/linear-product-link.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { AGENTS_COLLECTION } from '../src/identity/infrastructure/persistence/agent.schema.js';
import { LINEAR_COPY } from '../src/linear/application/linear-copy.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { FakeOpenEscalationsReader } from './fakes/fake-ticketing-ports.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const WEBHOOK_SECRET = 'lin_wh_e2e-signing-secret';
const [TODO, IN_PROGRESS, DONE, CANCELED] = FAKE_LINEAR_TEAM.states.map((state) => state.id) as [string, string, string, string];
const ADA_EMAIL = 'ada@acme.example.com';
const ADA_LINEAR = '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
/** A person of the workspace with no agent account in Tasuke. */
const STRANGER_LINEAR = 'b8c9d0e1-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

/**
 * ADR-0124 §6 through the real app, the real ticketing use cases and a fake of Linear, Tasuke → Linear: an agent's change of a ticket's status moves its
 * issue to the state the product's table maps it to; a status without a row moves nothing; a change the issue already stands for (the loop of a change that
 * came from Linear) is never pushed back; and Linear's echo of Tasuke's own move is dropped at intake.
 */
describe('Linear issue states from the ticket', () => {
  const linear = new FakeLinear(CLIENT);
  let base = '';
  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  const escalations = new FakeOpenEscalationsReader();
  const options: Parameters<typeof ticketingWorld>[0] & Pick<TestAppOptions, 'linear'> = {
    scheduler: { enabled: false }, // the runner is driven by hand, on the fake clock
    openEscalations: escalations,
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    linear: {
      oauth: { ...CLIENT, redirectUri: 'http://localhost:3001/integrations/linear/callback' },
      panelUrl: 'https://desk.example.com',
      webhookSecret: WEBHOOK_SECRET,
      get endpoints() {
        return { authorizationUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, revokeUrl: `${base}/oauth/revoke`, graphqlUrl: `${base}/graphql` };
      },
    },
  };
  const w = ticketingWorld(options);
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  beforeEach(async () => {
    const collections = ['linear_connections', 'linear_connection_attempts', 'linear_product_links', 'linear_ticket_issues', 'linear_comment_links', 'linear_webhook_deliveries', 'linear_issue_state_changes', 'ticket_activity', 'scheduled_tasks'];
    await Promise.all(collections.map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection(AGENTS_COLLECTION).updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
    linear.users = [{ id: ADA_LINEAR, email: ADA_EMAIL, app: false, active: true }];
    linear.issues.length = 0;
    linear.attachments.length = 0;
    linear.comments.length = 0;
    linear.issueStates.clear();
    linear.stateUpdates.length = 0;
  });

  const settle = async (): Promise<void> => {
    for (let round = 0; round < 6; round += 1) {
      while ((await w.dispatcher.drain()) > 0);
      if ((await runner.runDue()) === 0 && (await w.dispatcher.drain()) === 0) return;
    }
  };
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const of = (category: string, syncRole: string | null = null) => catalog.statuses.find((s) => s.category === category && s.syncRole === syncRole)?.id as string;
    return { IN_PROGRESS: of('OPEN', 'REOPEN'), SOLVED: of('SOLVED') };
  };
  /**
   * The organization connected, product A linked with a two-way table (In Progress ⇄ in progress, Done → solved, Canceled → solved too; solved → Done), and a
   * ticket of it with its issue, assigned to Ada, who moves it.
   */
  const aTicketWithItsIssue = async (): Promise<{ ticketId: string; issueId: string; status: Awaited<ReturnType<typeof statuses>> }> => {
    const status = await statuses();
    const { authorizationUrl } = expectOk(await w.app.get(StartLinearConnection).execute({ actor: admin }));
    expectOk(await w.app.get(CompleteLinearConnection).execute({ actor: admin, ...linear.consent(authorizationUrl) }));
    expectOk(
      await w.app.get(ConfigureLinearProductLink).execute({
        actor: adminOf(w.productA),
        productId: w.productA,
        teamId: FAKE_LINEAR_TEAM.id,
        projectId: null,
        commentMode: 'INTERNAL_NOTE',
        content: { publicMessages: false, internalNotes: false },
        statusesFromLinear: [
          { linearStateId: IN_PROGRESS, statusId: status.IN_PROGRESS },
          { linearStateId: DONE, statusId: status.SOLVED },
          { linearStateId: CANCELED, statusId: status.SOLVED },
        ],
        statusesToLinear: [
          { statusId: status.IN_PROGRESS, linearStateId: IN_PROGRESS },
          { statusId: status.SOLVED, linearStateId: DONE },
        ],
      }),
    );
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await settle();
    const issueId = linear.issues[0]?.id;
    if (issueId === undefined) throw new Error('the ticket got no issue');
    const actor = { type: 'AGENT' as const, tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' as const }], teamIds: await w.teamIdsOf(w.ada) };
    expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId, assigneeId: w.ada }));
    return { ticketId, issueId, status };
  };
  const move = async (ticketId: string, statusId: string): Promise<void> => {
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send({ statusId }).expect(200);
    await settle();
  };
  const stateOf = (issueId: string): string | undefined => {
    const issue = linear.issues.find((candidate) => candidate.id === issueId);
    return issue === undefined ? undefined : linear.stateOf(issue);
  };
  /** An issue webhook's body as Linear sends it: the issue moved from `from` to `stateId` by `actor` (a user by id, or an actor as Linear names it). */
  const issueMovedBody = (issueId: string, stateId: string, actor: string | { readonly id: string; readonly type: string } | null, from = IN_PROGRESS): string =>
    JSON.stringify({
      action: 'update',
      type: 'Issue',
      actor: typeof actor === 'string' ? { id: actor, type: 'user' } : actor,
      createdAt: w.clock.now().toISOString(),
      data: { id: issueId, teamId: FAKE_LINEAR_TEAM.id, stateId, state: { id: stateId, type: 'completed' }, updatedAt: w.clock.now().toISOString() },
      updatedFrom: { stateId: from, updatedAt: w.clock.now().toISOString() },
      organizationId: linear.workspace.id,
      webhookId: randomUUID(),
      webhookTimestamp: w.clock.now().getTime(),
    });
  /** A signed delivery of that body, under a new `Linear-Delivery` each time (a replay of a captured body gets one too: it is not signed). */
  const deliver = async (text: string): Promise<void> => {
    await w.http
      .post('/v1/integrations/linear/webhooks')
      .set('content-type', 'application/json; charset=utf-8')
      .set('linear-delivery', randomUUID())
      .set('linear-event', 'Issue')
      .set('linear-signature', createHmac('sha256', WEBHOOK_SECRET).update(text).digest('hex'))
      .send(text)
      .expect(200);
    await settle();
  };
  const issueMoved = (issueId: string, stateId: string, actor: string | { readonly id: string; readonly type: string } | null): Promise<void> => deliver(issueMovedBody(issueId, stateId, actor));
  /** The ticket's status changes in its history, oldest first: who made each and where it went. */
  const statusChanges = async (ticketId: string): Promise<Array<{ actor: { type: string; id: string | null }; toStatusId: string }>> => {
    const page = (await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body as { items: Array<{ type: string; actor: { type: string; id: string | null }; toStatusId?: string }> };
    return page.items.filter((item) => item.type === 'STATUS_CHANGED').map(({ actor, toStatusId }) => ({ actor, toStatusId: toStatusId as string })).reverse();
  };
  const connectionId = async (): Promise<string> => {
    const doc = await w.connection.collection<{ _id: Binary }>('linear_connections').findOne({});
    if (doc === null) throw new Error('no connection');
    return fromBinary(doc._id);
  };

  it('moves the issue to the state the product maps each new status of the ticket to, once each', async () => {
    const { ticketId, issueId, status } = await aTicketWithItsIssue();
    expect(stateOf(issueId)).toBe(TODO);

    await move(ticketId, status.IN_PROGRESS);
    expect(stateOf(issueId)).toBe(IN_PROGRESS);
    await move(ticketId, status.SOLVED);

    expect(stateOf(issueId)).toBe(DONE);
    expect(linear.stateUpdates).toEqual([
      { issueId, stateId: IN_PROGRESS },
      { issueId, stateId: DONE },
    ]);
  });

  it('never pushes a status the issue already stands for: Canceled means solved too, so solving the ticket leaves it Canceled (no loop with Linear)', async () => {
    const { ticketId, issueId, status } = await aTicketWithItsIssue();
    await move(ticketId, status.IN_PROGRESS);
    linear.issueStates.set(issueId, CANCELED); // a person canceled it in Linear (the webhook side applies it as solved)
    linear.stateUpdates.length = 0;

    await move(ticketId, status.SOLVED);

    expect(stateOf(issueId)).toBe(CANCELED);
    expect(linear.stateUpdates).toEqual([]);
  });

  it('drops Linear\'s echo of Tasuke\'s own move at intake: the ticket does not change, the issue is not moved again', async () => {
    const { ticketId, issueId, status } = await aTicketWithItsIssue();
    await move(ticketId, status.IN_PROGRESS);
    await move(ticketId, status.SOLVED);
    const updates = linear.stateUpdates.length;

    await issueMoved(issueId, DONE, linear.appActorId);

    expect(await w.connection.collection('linear_webhook_deliveries').countDocuments()).toBe(0);
    expect(linear.stateUpdates).toHaveLength(updates);
    expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED' });
  });

  // ADR-0124 §6 with ADR-0125, Linear → Tasuke: a change made in Linear moves the ticket by Tasuke's rules, once, and never bounces back.
  describe('from Linear', () => {
    it('solves the ticket when a person mapped to an agent moves the issue to Done: the history shows that agent, and nothing goes back to Linear', async () => {
      const { ticketId, issueId, status } = await aTicketWithItsIssue();
      await move(ticketId, status.IN_PROGRESS);
      linear.issueStates.set(issueId, DONE); // the person's move, in Linear
      const updates = linear.stateUpdates.length;

      await issueMoved(issueId, DONE, ADA_LINEAR);

      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED' });
      expect((await statusChanges(ticketId)).at(-1)).toEqual({ actor: { type: 'AGENT', id: w.ada }, toStatusId: status.SOLVED });
      expect(linear.stateUpdates).toHaveLength(updates);
    });

    it('solves the ticket when an automation of Linear moves the issue: the history shows Linear (the integration\'s actor), never a person', async () => {
      const { ticketId, issueId, status } = await aTicketWithItsIssue();
      await move(ticketId, status.IN_PROGRESS);
      linear.issueStates.set(issueId, DONE);
      const updates = linear.stateUpdates.length;

      await issueMoved(issueId, DONE, { id: 'integration-1', type: 'integration' });

      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED' });
      expect((await statusChanges(ticketId)).at(-1)).toEqual({ actor: { type: 'INTEGRATION', id: await connectionId() }, toStatusId: status.SOLVED });
      expect(linear.stateUpdates).toHaveLength(updates);
    });

    it('leaves the ticket as it is while an escalation is open (golden rule 6), with one internal note by Linear, once', async () => {
      const { ticketId, issueId, status } = await aTicketWithItsIssue();
      await move(ticketId, status.IN_PROGRESS);
      escalations.open(ticketId);
      try {
        const body = issueMovedBody(issueId, DONE, ADA_LINEAR);

        await deliver(body);
        await deliver(body); // the same change again, under a new delivery

        expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN' });
        const notes = await w.connection.collection<{ author: { type: string }; pii: { body: string } }>('messages').find({ ticketId: toBinary(ticketId), visibility: 'INTERNAL' }).toArray();
        expect(notes.map((note) => note.author.type)).toEqual(['INTEGRATION']);
        expect(notes.map((note) => note.pii.body)).toEqual([LINEAR_COPY.stateChangeRefusedOpenEscalations]);
      } finally {
        escalations.close(ticketId); // the reader is shared by the file: a failed assertion must not leave the escalation open for the next tests
      }
    });

    it('changes nothing for a person with no agent account, and leaves one comment on the issue', async () => {
      const { ticketId, issueId, status } = await aTicketWithItsIssue();
      await move(ticketId, status.IN_PROGRESS);
      linear.users.push({ id: STRANGER_LINEAR, email: 'stranger@example.com', app: false, active: true });
      const body = issueMovedBody(issueId, DONE, STRANGER_LINEAR);

      await deliver(body);
      await deliver(body);

      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN' });
      expect(linear.comments.filter((comment) => comment.issueId === issueId && comment.body === LINEAR_COPY.stateChangeUnmapped)).toHaveLength(1);
    });

    it('never applies a replayed change twice: a ticket moved back in Tasuke stays where it is', async () => {
      const { ticketId, issueId, status } = await aTicketWithItsIssue();
      await move(ticketId, status.IN_PROGRESS);
      const body = issueMovedBody(issueId, DONE, ADA_LINEAR);
      await deliver(body);
      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED' });
      await move(ticketId, status.IN_PROGRESS);

      await deliver(body); // a captured body sent again with a new Linear-Delivery

      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN' });
    });
  });
});
