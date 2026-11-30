import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompleteLinearConnection, StartLinearConnection } from '../src/linear/application/linear-connection.js';
import { LINEAR_COPY } from '../src/linear/application/linear-copy.js';
import { ConfigureLinearProductLink } from '../src/linear/application/linear-product-link.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { AGENTS_COLLECTION } from '../src/identity/infrastructure/persistence/agent.schema.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { FakeLinearTeam } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { expectOk } from './support/result.js';
import { admin, adminOf, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const WEBHOOK_SECRET = 'lin_wh_e2e-signing-secret';
const ADA_EMAIL = 'ada@acme.example.com';
const ADA_LINEAR = '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const [, IN_PROGRESS, DONE] = FAKE_LINEAR_TEAM.states.map((state) => state.id) as [string, string, string, string];
/** Product B's own Linear team, with states of its own. */
const TEAM_B: FakeLinearTeam = {
  id: '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f0b',
  name: 'Operations',
  key: 'OPS',
  projects: [],
  states: [
    { id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1eb1', name: 'Todo', type: 'unstarted', position: 1 },
    { id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1eb2', name: 'In Progress', type: 'started', position: 2 },
  ],
};
const B_IN_PROGRESS = TEAM_B.states[1]?.id as string;
const REASON = 'The customer wrote to the wrong product';

/**
 * ADR-0124 §8 through the real app, the real ticketing use cases (ADR-0095 move, ADR-0035 split) and a fake of Linear. A move opens a NEW ticket in the
 * destination: the moved ticket's issue gets one last comment that never names the destination and keeps its state, and is synced no more either way; the
 * new ticket gets an issue of its own in the destination's team when that product is linked, exactly as a new ticket. A split keeps the original's issue,
 * and the new ticket follows its product's rule.
 */
describe('Linear issues of moved and split tickets', () => {
  const linear = new FakeLinear(CLIENT);
  let base = '';
  beforeAll(async () => {
    base = await linear.start();
    linear.teams = [FAKE_LINEAR_TEAM, TEAM_B];
  });
  afterAll(async () => {
    await linear.stop();
  });
  const options: Parameters<typeof ticketingWorld>[0] & Pick<TestAppOptions, 'linear'> = {
    scheduler: { enabled: false }, // the runner is driven by hand, on the fake clock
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
    const collections = ['linear_connections', 'linear_connection_attempts', 'linear_product_links', 'linear_ticket_issues', 'linear_comment_links', 'linear_comment_refusals', 'linear_webhook_deliveries', 'linear_issue_state_changes', 'scheduled_tasks'];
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
  const inProgressOf = async (productId: string): Promise<string> => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot();
    return catalog.statuses.find((s) => s.category === 'OPEN' && s.syncRole === 'REOPEN')?.id as string;
  };
  const connect = async (): Promise<void> => {
    const { authorizationUrl } = expectOk(await w.app.get(StartLinearConnection).execute({ actor: admin }));
    expectOk(await w.app.get(CompleteLinearConnection).execute({ actor: admin, ...linear.consent(authorizationUrl) }));
  };
  /** A product linked to its team, both ways: In Progress ⇄ the team's In Progress (and Done → in progress too, for A, so a webhook has a row to apply). */
  const link = async (productId: string, team: FakeLinearTeam, inProgress: string): Promise<void> => {
    const status = await inProgressOf(productId);
    expectOk(
      await w.app.get(ConfigureLinearProductLink).execute({
        actor: adminOf(productId),
        productId,
        teamId: team.id,
        projectId: null,
        commentMode: 'INTERNAL_NOTE',
        content: { publicMessages: false, internalNotes: false },
        statusesFromLinear: [{ linearStateId: inProgress, statusId: status }, ...(team === FAKE_LINEAR_TEAM ? [{ linearStateId: DONE, statusId: status }] : [])],
        statusesToLinear: [{ statusId: status, linearStateId: inProgress }],
      }),
    );
  };
  const openTicket = async (): Promise<string> => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await settle();
    return ticketId;
  };
  const issuesOf = (teamId: string) => linear.issues.filter((issue) => issue.teamId === teamId);
  const linkOf = (ticketId: string) => w.connection.collection<{ status: string; linearIssueId: string; detachedAt: Date | null }>('linear_ticket_issues').findOne({ ticketId: toBinary(ticketId) });
  const moveToB = async (ticketId: string): Promise<string> => {
    const { toTicketId } = (await w.as(w.http.post(`/v1/tickets/${ticketId}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: REASON }).expect(200)).body as { toTicketId: string };
    await settle();
    return toTicketId;
  };
  const signed = async (event: string, body: unknown): Promise<void> => {
    const text = JSON.stringify(body);
    await w.http
      .post('/v1/integrations/linear/webhooks')
      .set('content-type', 'application/json; charset=utf-8')
      .set('linear-delivery', randomUUID())
      .set('linear-event', event)
      .set('linear-signature', createHmac('sha256', WEBHOOK_SECRET).update(text).digest('hex'))
      .send(text)
      .expect(200);
    await settle();
  };
  const envelope = (type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    action: extra['action'] ?? 'create',
    type,
    actor: { id: ADA_LINEAR, type: 'user' },
    createdAt: w.clock.now().toISOString(),
    data,
    organizationId: linear.workspace.id,
    webhookId: randomUUID(),
    webhookTimestamp: w.clock.now().getTime(),
    ...extra,
  });
  const commentOnIssue = (issueId: string) => signed('Comment', envelope('Comment', { id: randomUUID(), body: 'Fixed on our side', issueId, userId: ADA_LINEAR, user: { id: ADA_LINEAR, email: ADA_EMAIL } }));
  const issueMoved = (issueId: string, stateId: string, from: string) =>
    signed(
      'Issue',
      envelope('Issue', { id: issueId, teamId: FAKE_LINEAR_TEAM.id, stateId, state: { id: stateId, type: 'started' }, updatedAt: w.clock.now().toISOString() }, { action: 'update', updatedFrom: { stateId: from } }),
    );
  const messagesOf = (ticketId: string) => w.connection.collection('messages').countDocuments({ ticketId: toBinary(ticketId) });

  describe('a ticket moved from linked product A to linked product B', () => {
    it('leaves one last comment on the old issue and keeps its state; the new ticket gets one issue in B\'s team; the old issue syncs no more either way', async () => {
      await connect();
      await link(w.productA, FAKE_LINEAR_TEAM, IN_PROGRESS);
      await link(w.productB, TEAM_B, B_IN_PROGRESS);
      const fromTicketId = await openTicket();
      const [oldIssue] = issuesOf(FAKE_LINEAR_TEAM.id);
      if (oldIssue === undefined) throw new Error('the ticket got no issue');
      const oldState = linear.stateOf(oldIssue);

      const toTicketId = await moveToB(fromTicketId);
      await settle(); // a second pass schedules nothing more (the dedupe keys keep one of each)

      // The old issue: one comment by the app that never names the destination, its state as it was, its link kept but detached.
      const lastComments = linear.comments.filter((comment) => comment.issueId === oldIssue.id);
      expect(lastComments.map((comment) => comment.body)).toEqual([LINEAR_COPY.ticketMovedAway]);
      expect(JSON.stringify(lastComments)).not.toMatch(/BBB|Operations|OPS/);
      expect(linear.stateOf(oldIssue)).toBe(oldState);
      expect(linear.stateUpdates).toEqual([]);
      expect(await linkOf(fromTicketId)).toMatchObject({ status: 'DETACHED', linearIssueId: oldIssue.id, detachedAt: expect.any(Date) as unknown });

      // The new ticket: exactly one new issue, in B's team (the ticket-opened path; nothing else creates one).
      expect(issuesOf(TEAM_B.id)).toHaveLength(1);
      expect(linear.issues).toHaveLength(2);
      const newIssue = issuesOf(TEAM_B.id)[0];
      expect(await linkOf(toTicketId)).toMatchObject({ status: 'CREATED', linearIssueId: newIssue?.id });

      // The panel's read of the new ticket: its own issue and, for an agent who may read the ticket it came from, the old one as its previous issue
      // (identifier and address only). Bob works B only: the origin is named to him by number alone (ADR-0017), so its issue is not shown either.
      const readAs = async (agentId: string) => (await w.as(w.http.get(`/v1/tickets/${toTicketId}/linear-issue`), w.agent(agentId)).expect(200)).body as unknown;
      const own = { identifier: newIssue?.identifier, url: newIssue?.url };
      expect(await readAs(w.bob)).toStrictEqual({ linked: true, issue: own, previous: null, creatable: false });
      expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.sam, productId: w.productB, role: 'VIEWER' }));
      expect(await readAs(w.sam)).toStrictEqual({ linked: true, issue: own, previous: { identifier: oldIssue.identifier, url: oldIssue.url }, creatable: false });

      // Linear → Tasuke on the old issue: a comment reaches neither ticket, nor is it answered; a state change moves nothing.
      const [fromMessages, toMessages, comments] = [await messagesOf(fromTicketId), await messagesOf(toTicketId), linear.comments.length];
      await commentOnIssue(oldIssue.id);
      await issueMoved(oldIssue.id, DONE, IN_PROGRESS);
      expect([await messagesOf(fromTicketId), await messagesOf(toTicketId), linear.comments.length]).toEqual([fromMessages, toMessages, comments]);
      expect(await w.stored(fromTicketId)).toMatchObject({ state: 'DISCARDED' });
      expect(await w.stored(toTicketId)).toMatchObject({ statusCategory: 'NEW' });

      // Tasuke → Linear: a status change of the new ticket moves only the new issue.
      await w.as(w.http.post(`/v1/tickets/${toTicketId}/transitions`), w.agent(w.bob)).send({ statusId: await inProgressOf(w.productB) }).expect(200);
      await settle();
      expect(linear.stateUpdates).toEqual([{ issueId: newIssue?.id, stateId: B_IN_PROGRESS }]);
      expect(linear.stateOf(oldIssue)).toBe(oldState);
    });
  });

  it('leaves the last comment on the old issue and creates no issue when the ticket moves to a product that is not linked', async () => {
    await connect();
    await link(w.productA, FAKE_LINEAR_TEAM, IN_PROGRESS);
    const fromTicketId = await openTicket();
    const [oldIssue] = linear.issues;

    const toTicketId = await moveToB(fromTicketId);

    expect(linear.comments.filter((comment) => comment.issueId === oldIssue?.id).map((comment) => comment.body)).toEqual([LINEAR_COPY.ticketMovedAway]);
    expect(linear.issues).toHaveLength(1);
    expect(await linkOf(toTicketId)).toBeNull();
    expect(await linkOf(fromTicketId)).toMatchObject({ status: 'DETACHED' });
  });

  it('keeps the original\'s issue when a ticket of a linked product is split, and gives the new ticket an issue of its own', async () => {
    await connect();
    await link(w.productA, FAKE_LINEAR_TEAM, IN_PROGRESS);
    const ticketId = await openTicket();
    const original = await linkOf(ticketId);
    const second = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Another question' }).expect(201)).body as { id: string }).id;

    const { id: splitId } = (await w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${second}/split`), w.agent(w.ada)).expect(201)).body as { id: string };
    await settle();

    expect(await linkOf(ticketId)).toMatchObject({ status: 'CREATED', linearIssueId: original?.linearIssueId });
    const theirs = await linkOf(splitId);
    expect(theirs).toMatchObject({ status: 'CREATED' });
    expect(theirs?.linearIssueId).not.toBe(original?.linearIssueId);
    expect(linear.issues.map((issue) => issue.id).sort()).toEqual([original?.linearIssueId, theirs?.linearIssueId].sort());
    expect(linear.comments).toEqual([]); // nothing ends: no last comment anywhere
  });

  it('gives a ticket split into an unlinked product no issue, and the original keeps its own', async () => {
    await connect();
    await link(w.productA, FAKE_LINEAR_TEAM, IN_PROGRESS);
    const ticketId = await openTicket();
    const second = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Another question' }).expect(201)).body as { id: string }).id;

    const { id: splitId } = (await w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${second}/split`), w.agent(w.ada)).send({ productId: w.productB, reason: REASON }).expect(201)).body as { id: string };
    await settle();

    expect(await linkOf(splitId)).toBeNull();
    expect(await linkOf(ticketId)).toMatchObject({ status: 'CREATED' });
    expect(linear.issues).toHaveLength(1);
  });
});

