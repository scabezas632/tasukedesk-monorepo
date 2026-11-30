import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompleteLinearConnection, StartLinearConnection } from '../src/linear/application/linear-connection.js';
import { ConfigureLinearProductLink } from '../src/linear/application/linear-product-link.js';
import type { LinearContentSwitches } from '../src/linear/domain/linear-product-link.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { expectOk } from './support/result.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const PANEL = 'https://desk.example.com';
const FOLLOW_UP = 'It is still charged twice';
const REPLY = 'We refunded the second charge';

/**
 * ADR-0124 §4, §5 through the real app and a fake of Linear: the new messages of a ticket with an issue become comments of the issue, posted once by the app in
 * each author's name, only of the kinds its product sends: the customer's messages and the agents' replies once delivered (golden rule 4), the internal notes
 * marked as internal (golden rule 2), and never the requester's e-mail (golden rule 7).
 */
describe('Messages of a ticket as Linear comments', () => {
  const linear = new FakeLinear(CLIENT);
  let base = '';
  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  // The ticketing world takes the options it knows by name and hands every option to the test app; `linear` reads the fake's address once it listens.
  const options: Parameters<typeof ticketingWorld>[0] & Pick<TestAppOptions, 'linear'> = {
    scheduler: { enabled: false }, // the runner is driven by hand, on the fake clock
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    linear: {
      oauth: { ...CLIENT, redirectUri: 'http://localhost:3001/integrations/linear/callback' },
      panelUrl: PANEL,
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
    await Promise.all(['linear_connections', 'linear_connection_attempts', 'linear_product_links', 'linear_ticket_issues', 'linear_comment_links', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    linear.issues.length = 0;
    linear.attachments.length = 0;
    linear.comments.length = 0;
  });

  const connect = async (): Promise<void> => {
    const { authorizationUrl } = expectOk(await w.app.get(StartLinearConnection).execute({ actor: admin }));
    expectOk(await w.app.get(CompleteLinearConnection).execute({ actor: admin, ...linear.consent(authorizationUrl) }));
  };
  const linkProductA = async (content: LinearContentSwitches): Promise<void> => {
    expectOk(
      await w.app.get(ConfigureLinearProductLink).execute({ actor: adminOf(w.productA), productId: w.productA, teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode: 'INTERNAL_NOTE', content, statusesFromLinear: [], statusesToLinear: [] }),
    );
  };
  /** Events dispatched and due tasks run until nothing is left: a task's event schedules the next task. */
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 5; round += 1) {
      while ((await w.dispatcher.drain()) > 0);
      if ((await runner.runDue()) === 0 && (await w.dispatcher.drain()) === 0) return;
    }
  };
  /** A ticket of product A with its issue, then a message of the customer, an internal note and a reply of Ada still in its undo window. */
  const aConversation = async (): Promise<string> => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await settle();
    expect(linear.issues).toHaveLength(1);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: `${FOLLOW_UP}, write to ${SECRET_EMAIL}` }).expect(201);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: REPLY }).expect(201);
    await settle();
    return ticketId;
  };
  const deliverReplies = async (): Promise<void> => {
    w.clock.advance({ seconds: 11 }); // past the undo window
    await settle();
  };
  const links = (ticketId: string) => w.connection.collection('linear_comment_links').find({ ticketId: toBinary(ticketId) }).toArray();

  it('posts the customer message, the note marked as internal and, once delivered, the reply, each once and in its author\'s name', async () => {
    await connect();
    await linkProductA({ publicMessages: true, internalNotes: true });

    const ticketId = await aConversation();
    expect(linear.comments.map((comment) => comment.body.split('\n')[0])).toEqual(['**Mensaje del cliente**', '**Nota interna**']); // the reply is in its undo window
    await deliverReplies();
    await settle();

    const issueId = linear.issues[0]?.id;
    expect(linear.comments).toEqual([
      expect.objectContaining({ issueId, createAsUser: SECRET_NAME, body: expect.stringContaining(FOLLOW_UP) as unknown }),
      expect.objectContaining({ issueId, createAsUser: 'Ada Lovelace', body: expect.stringContaining('Canary internal note') as unknown }),
      expect.objectContaining({ issueId, createAsUser: 'Ada Lovelace', body: expect.stringMatching(/^\*\*Respuesta al cliente\*\*[\s\S]*We refunded the second charge/) as unknown }),
    ]);
    for (const comment of linear.comments) expect(comment.body).toContain(`[Abrir el ticket en Tasuke Desk](${PANEL}/inbox/${ticketId}?product=${w.productA})`);
    expect(JSON.stringify(linear.comments)).not.toContain(SECRET_EMAIL);
    expect(JSON.stringify(linear.comments)).not.toContain('Canary body'); // the opening message is the issue's, never a comment
    expect(await links(ticketId)).toEqual(Array.from({ length: 3 }, () => expect.objectContaining({ status: 'POSTED', origin: 'TASUKE' }) as unknown));
    expect((await w.connection.collection('outbox').find({ type: 'linear.comment-posted' }).toArray()).map((row) => Object.keys(row['payload'] as object).sort())).toEqual(
      Array.from({ length: 3 }, () => ['commentLinkId', 'linearCommentId', 'linearIssueId', 'messageId', 'productId', 'ticketId', 'visibility']),
    );
  });

  it('posts the internal note only while the product sends internal notes', async () => {
    await connect();
    await linkProductA({ publicMessages: true, internalNotes: false });

    await aConversation();
    await deliverReplies();

    expect(linear.comments.map((comment) => comment.body.split('\n')[0])).toEqual(['**Mensaje del cliente**', '**Respuesta al cliente**']);
    expect(JSON.stringify(linear.comments)).not.toContain('Canary internal note');
  });

  it('posts nothing while both switches are off', async () => {
    await connect();
    await linkProductA({ publicMessages: false, internalNotes: false });

    const ticketId = await aConversation();
    await deliverReplies();

    expect(linear.comments).toEqual([]);
    expect(await links(ticketId)).toEqual([]);
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ type: 'linear.post-ticket-comment' })).toBe(0);
  });

  it('keeps a message written while the issue is still on its way waiting past an hour, without spending its attempts, and posts it once the issue exists', async () => {
    await connect();
    await linkProductA({ publicMessages: true, internalNotes: false });
    linear.graphqlOutage = { status: 503 }; // the issue's task keeps retrying: its scheduler key is what tells the comment the issue is on its way

    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: FOLLOW_UP }).expect(201);
    for (let minutes = 0; minutes < 100; minutes += 5) {
      await settle();
      w.clock.advance({ minutes: 5 });
    }
    expect(linear.issues).toEqual([]);
    const waiting = await w.connection.collection('scheduled_tasks').findOne({ type: 'linear.post-ticket-comment', status: 'PENDING' });
    expect(waiting).toMatchObject({ attempts: 0, deferredSince: expect.any(Date) as unknown });

    linear.graphqlOutage = undefined;
    for (let minutes = 0; minutes < 30; minutes += 5) {
      await settle();
      w.clock.advance({ minutes: 5 });
    }
    await settle();

    expect(linear.issues).toHaveLength(1);
    expect(linear.comments).toEqual([expect.objectContaining({ issueId: linear.issues[0]?.id, body: expect.stringContaining(FOLLOW_UP) as unknown })]);
    expect(await links(ticketId)).toEqual([expect.objectContaining({ status: 'POSTED' })]);
  });
});
