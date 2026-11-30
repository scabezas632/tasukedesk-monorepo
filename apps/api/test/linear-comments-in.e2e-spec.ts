import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENTS_COLLECTION } from '../src/identity/infrastructure/persistence/agent.schema.js';
import { CompleteLinearConnection, StartLinearConnection } from '../src/linear/application/linear-connection.js';
import { LINEAR_COPY } from '../src/linear/application/linear-copy.js';
import { ConfigureLinearProductLink } from '../src/linear/application/linear-product-link.js';
import type { LinearCommentMode } from '../src/linear/domain/linear-product-link.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { MESSAGES_COLLECTION } from '../src/ticketing/infrastructure/persistence/message.schema.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { expectOk } from './support/result.js';
import { admin, adminOf, SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const WEBHOOK_SECRET = 'lin_wh_e2e-signing-secret';
const PANEL = 'https://desk.example.com';
const ADA_EMAIL = 'ada@acme.example.com';
const SAM_EMAIL = 'sam@acme.example.com';
const ADA_LINEAR = '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const COMMENT_TEXT = 'Fixed in v2.3: restart the VPN client';

/**
 * ADR-0124 §3, §5 through the real app, the real ticketing use cases and a fake of Linear: a comment created in Linear on a ticket's issue enters the ticket
 * once, as the agent its author is (golden rule 3), as an internal note or, for a product that chose it, through `ReplyToCustomer` (golden rules 1 and 4);
 * an unmapped author gets one notice on the issue; edits never sync; and nothing imported is posted back to Linear, even with both content switches on.
 */
describe('Linear comments into the ticket', () => {
  const linear = new FakeLinear(CLIENT);
  let base = '';
  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  const options: Parameters<typeof ticketingWorld>[0] & Pick<TestAppOptions, 'linear'> = {
    scheduler: { enabled: false }, // the runner is driven by hand, on the fake clock
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    linear: {
      oauth: { ...CLIENT, redirectUri: 'http://localhost:3001/integrations/linear/callback' },
      panelUrl: PANEL,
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
    // Agents have no address until their identity provider gives one: the test sets them, as a sign-in would.
    await w.connection.collection(AGENTS_COLLECTION).updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
    await w.connection.collection(AGENTS_COLLECTION).updateOne({ _id: toBinary(w.sam) }, { $set: { email: SAM_EMAIL } });
    const collections = ['linear_connections', 'linear_connection_attempts', 'linear_product_links', 'linear_ticket_issues', 'linear_comment_links', 'linear_comment_refusals', 'linear_webhook_deliveries', 'scheduled_tasks'];
    await Promise.all(collections.map((name) => w.connection.collection(name).deleteMany({})));
    linear.issues.length = 0;
    linear.attachments.length = 0;
    linear.comments.length = 0;
    linear.users = [];
  });

  const settle = async (): Promise<void> => {
    for (let round = 0; round < 6; round += 1) {
      while ((await w.dispatcher.drain()) > 0);
      if ((await runner.runDue()) === 0 && (await w.dispatcher.drain()) === 0) return;
    }
  };
  /** The organization connected, product A linked with both content switches on (so an echo would show) and the comment mode given, a ticket with its issue. */
  const aTicketWithItsIssue = async (commentMode: LinearCommentMode): Promise<{ ticketId: string; issueId: string }> => {
    const { authorizationUrl } = expectOk(await w.app.get(StartLinearConnection).execute({ actor: admin }));
    expectOk(await w.app.get(CompleteLinearConnection).execute({ actor: admin, ...linear.consent(authorizationUrl) }));
    const content = { publicMessages: true, internalNotes: true };
    expectOk(await w.app.get(ConfigureLinearProductLink).execute({ actor: adminOf(w.productA), productId: w.productA, teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode, content, statusesFromLinear: [], statusesToLinear: [] }));
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await settle();
    const issueId = linear.issues[0]?.id;
    if (issueId === undefined) throw new Error('the ticket got no issue');
    return { ticketId, issueId };
  };
  /**
   * A comment webhook as Linear sends it, signed, with a fresh delivery id unless one is given. Its author is a user of the workspace (Linear answers for
   * them, with the address given) unless `email` is `null`, the webhook's `user` then carrying no address.
   */
  const comment = (issueId: string, over: { id?: string; action?: string; email?: string | null; userId?: string; body?: string; app?: boolean } = {}) => {
    const userId = over.userId ?? ADA_LINEAR;
    const user = over.email === null ? { id: userId } : { id: userId, email: over.email ?? ADA_EMAIL };
    if (over.email !== null && !linear.users.some((known) => known.id === userId)) linear.users.push({ id: userId, email: over.email ?? ADA_EMAIL, app: over.app ?? false, active: true });
    return {
      action: over.action ?? 'create',
      type: 'Comment',
      actor: { id: userId, type: 'user' },
      createdAt: w.clock.now().toISOString(),
      data: { id: over.id ?? randomUUID(), body: over.body ?? COMMENT_TEXT, issueId, userId, user },
      organizationId: linear.workspace.id,
      webhookId: randomUUID(),
      webhookTimestamp: w.clock.now().getTime(),
    };
  };
  const deliver = async (body: unknown): Promise<void> => {
    const text = JSON.stringify(body);
    await w.http
      .post('/v1/integrations/linear/webhooks')
      .set('content-type', 'application/json; charset=utf-8')
      .set('linear-delivery', randomUUID())
      .set('linear-event', 'Comment')
      .set('linear-signature', createHmac('sha256', WEBHOOK_SECRET).update(text).digest('hex'))
      .send(text)
      .expect(200);
    await settle();
  };
  const messagesOf = (ticketId: string) => w.connection.collection(MESSAGES_COLLECTION).find({ ticketId: toBinary(ticketId) }).sort({ createdAt: 1 }).toArray();
  const added = async (ticketId: string) => (await messagesOf(ticketId)).slice(1); // the first one opened the ticket
  const pairs = (ticketId: string) => w.connection.collection('linear_comment_links').find({ ticketId: toBinary(ticketId) }).toArray();

  it('takes a comment in as an internal note of the agent its author is, once, and never posts it back to Linear (both switches on)', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('INTERNAL_NOTE');
    const created = comment(issueId);

    await deliver(created);
    await deliver(created); // Linear's retry or a replay, under another delivery id

    expect(await added(ticketId)).toEqual([expect.objectContaining({ visibility: 'INTERNAL', author: { type: 'AGENT', id: toBinary(w.ada) } })]);
    expect(await pairs(ticketId)).toEqual([expect.objectContaining({ origin: 'LINEAR', status: 'POSTED', visibility: 'INTERNAL', linearCommentId: created.data.id })]);
    expect(linear.comments).toEqual([]); // no echo: the note's own Linear comment task found the pair
    expect(await w.connection.collection('outbox').countDocuments({ type: 'linear.comment-imported' })).toBe(1);
    const { body } = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200);
    expect(JSON.stringify(body)).toContain('Fixed in v2.3');
  });

  it('reads the author\'s e-mail from Linear when the webhook carried none', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('INTERNAL_NOTE');
    linear.users = [{ id: ADA_LINEAR, email: ADA_EMAIL, app: false, active: true }];

    await deliver(comment(issueId, { email: null }));

    expect(await added(ticketId)).toEqual([expect.objectContaining({ visibility: 'INTERNAL', author: { type: 'AGENT', id: toBinary(w.ada) } })]);
  });

  it('answers the customer through ReplyToCustomer for a product that chose public replies: in its undo window first, sent once it passes, never echoed', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('PUBLIC_REPLY');

    await deliver(comment(issueId));
    const [reply] = await added(ticketId);
    expect(reply).toMatchObject({ visibility: 'PUBLIC', author: { type: 'AGENT', id: toBinary(w.ada) }, reply: expect.objectContaining({ status: 'SCHEDULED' }) as unknown });
    const before = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
    expect(JSON.stringify(before.body)).not.toContain('Fixed in v2.3'); // golden rule 4: not yet

    w.clock.advance({ seconds: 11 }); // past the undo window
    await settle();

    expect((await added(ticketId))[0]).toMatchObject({ reply: expect.objectContaining({ status: 'SENT' }) as unknown });
    const after = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
    expect(JSON.stringify(after.body)).toContain('Fixed in v2.3');
    expect(await pairs(ticketId)).toEqual([expect.objectContaining({ origin: 'LINEAR', visibility: 'PUBLIC' })]);
    expect(linear.comments).toEqual([]); // the delivered reply found its pair
  });

  it('takes nothing in and answers nothing from an app of the workspace, even when its webhook carried an address: a notice to another app could loop', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('INTERNAL_NOTE');

    await deliver(comment(issueId, { userId: randomUUID(), email: ADA_EMAIL, app: true }));

    expect(await added(ticketId)).toEqual([]);
    expect(linear.comments).toEqual([]);
    expect(await w.connection.collection('linear_comment_refusals').countDocuments()).toBe(0);
  });

  it('takes a comment of an agent who is not of the owning help desk in as an internal note: ReplyToCustomer refused it, nothing reached the customer', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('PUBLIC_REPLY');

    await deliver(comment(issueId, { email: SAM_EMAIL, userId: randomUUID() }));
    w.clock.advance({ seconds: 11 });
    await settle();

    expect(await added(ticketId)).toEqual([expect.objectContaining({ visibility: 'INTERNAL', author: { type: 'AGENT', id: toBinary(w.sam) }, reply: null })]);
    const seen = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
    expect(JSON.stringify(seen.body)).not.toContain('Fixed in v2.3');
    expect(await pairs(ticketId)).toEqual([expect.objectContaining({ origin: 'LINEAR', visibility: 'INTERNAL' })]);
  });

  it('refuses a comment whose author is no agent: nothing enters, one notice by the app on the issue, and neither a replay nor the notice coming back does more', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('INTERNAL_NOTE');
    const stranger = comment(issueId, { email: 'stranger@elsewhere.example.com', userId: randomUUID() });

    await deliver(stranger);
    await deliver(stranger);
    const [notice] = linear.comments;
    await deliver(comment(issueId, { id: notice?.id ?? 'none', userId: randomUUID(), email: 'someone@acme.example.com', body: notice?.body ?? '' }));

    expect(await added(ticketId)).toEqual([]);
    expect(linear.comments).toEqual([{ id: expect.any(String) as unknown, issueId, body: LINEAR_COPY.refusedUnmapped, createAsUser: undefined }]);
    expect(await w.connection.collection('linear_comment_refusals').find().toArray()).toEqual([expect.objectContaining({ linearCommentId: stranger.data.id, reason: 'AUTHOR_UNMAPPED', status: 'POSTED' })]);
    const [event] = await w.connection.collection('outbox').find({ type: 'linear.comment-refused' }).toArray();
    expect(JSON.stringify(event)).not.toContain('stranger');
  });

  it('never syncs an edit or a deletion of a comment', async () => {
    const { ticketId, issueId } = await aTicketWithItsIssue('INTERNAL_NOTE');

    await deliver(comment(issueId, { action: 'update' }));
    await deliver(comment(issueId, { action: 'remove' }));

    expect(await added(ticketId)).toEqual([]);
    expect(linear.comments).toEqual([]);
  });
});
