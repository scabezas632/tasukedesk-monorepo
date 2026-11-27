import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompleteLinearConnection, DisconnectLinear, StartLinearConnection } from '../src/linear/application/linear-connection.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeLinear } from './fakes/fake-linear-server.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const WEBHOOK_SECRET = 'lin_wh_e2e-signing-secret';
const WEBHOOKS = '/v1/integrations/linear/webhooks';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const SECRET_BODY = 'Canary Linear comment body';
const SECRET_EMAIL = 'grace.canary@example.com';

/**
 * ADR-0124 §7 through the real app: Linear's webhooks of the connected workspace, signed with the OAuth app's webhook secret, are answered 200 at once, kept
 * once per delivery and processed by `linear.process-webhook`; a bad signature or a replay is a 401; a workspace no organization connected, and the app's own
 * changes, are answered and dropped; «OAuthApp revoked» marks the connection REVOKED.
 */
describe('Linear webhooks: POST /v1/integrations/linear/webhooks', () => {
  const linear = new FakeLinear(CLIENT);
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  let base = '';
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let runner: ScheduledTaskRunner;
  const db = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const directory = (): Connection => app.get<Connection>(DIRECTORY_CONNECTION);

  beforeAll(async () => {
    base = await linear.start();
    app = await createTestApp({
      clock,
      scheduler: { enabled: false }, // the runner is driven by hand, on the fake clock
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      linear: {
        oauth: { ...CLIENT, redirectUri: 'http://localhost:3001/integrations/linear/callback' },
        webhookSecret: WEBHOOK_SECRET,
        endpoints: { authorizationUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, revokeUrl: `${base}/oauth/revoke`, graphqlUrl: `${base}/graphql` },
      },
    });
    http = request(app.app.getHttpServer());
    runner = app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });
  afterAll(async () => {
    await app.close();
    await linear.stop();
  });
  beforeEach(async () => {
    expectOk(await app.get(DisconnectLinear).execute({ actor: root })); // forgets the workspace too
    await Promise.all(['linear_connections', 'linear_connection_attempts', 'linear_webhook_deliveries', 'scheduled_tasks', 'outbox'].map((name) => db().collection(name).deleteMany({})));
    const { authorizationUrl } = expectOk(await app.get(StartLinearConnection).execute({ actor: root }));
    expectOk(await app.get(CompleteLinearConnection).execute({ actor: root, ...linear.consent(authorizationUrl) }));
  });

  const comment = (over: Record<string, unknown> = {}) => ({
    action: 'create',
    type: 'Comment',
    actor: { id: 'f1e2d3c4-1a2b-4c3d-8e9f-0a1b2c3d4e5f', type: 'user', name: 'Grace', email: SECRET_EMAIL },
    createdAt: clock.now().toISOString(),
    data: { id: randomUUID(), body: SECRET_BODY, issueId: randomUUID(), userId: 'f1e2d3c4-1a2b-4c3d-8e9f-0a1b2c3d4e5f', user: { id: 'f1e2d3c4-1a2b-4c3d-8e9f-0a1b2c3d4e5f', email: SECRET_EMAIL } },
    organizationId: linear.workspace.id,
    webhookId: randomUUID(),
    webhookTimestamp: clock.now().getTime(),
    ...over,
  });
  /** A delivery as Linear sends it: the JSON, its hex HMAC-SHA256 with the signing secret, a UUID v4 delivery id. */
  const deliver = (body: unknown, over: { secret?: string; deliveryId?: string; tamper?: boolean } = {}) => {
    const text = JSON.stringify(body);
    const signature = createHmac('sha256', over.secret ?? WEBHOOK_SECRET).update(text).digest('hex');
    return http
      .post(WEBHOOKS)
      .set('content-type', 'application/json; charset=utf-8')
      .set('linear-delivery', over.deliveryId ?? randomUUID())
      .set('linear-event', String((body as { type?: unknown }).type))
      .set('linear-signature', signature)
      .send(over.tamper === true ? text.replace('create', 'remove') : text);
  };
  const deliveries = () => db().collection('linear_webhook_deliveries').find().toArray();
  const webhookTasks = () => db().collection('scheduled_tasks').find({ type: 'linear.process-webhook' }).toArray();
  const expectRejected = (res: request.Response): void => {
    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body).code).toBe('LINEAR_WEBHOOK_REJECTED');
    expect(JSON.stringify(res.body)).not.toMatch(/signature|timestamp|secret/i); // says nothing more
  };

  it('answers a signed delivery 200 with no body, keeps it once and processes it after the answer', async () => {
    const res = await deliver(comment()).expect(200);
    expect(res.text).toBe('');

    expect(await deliveries()).toEqual([expect.objectContaining({ workspaceId: linear.workspace.id, event: expect.objectContaining({ kind: 'COMMENT', body: SECRET_BODY }) as unknown })]);
    expect(await webhookTasks()).toEqual([expect.objectContaining({ status: 'PENDING' })]);
    expect(JSON.stringify((await webhookTasks())[0]?.['payload'])).not.toContain(SECRET_BODY); // the task carries the delivery id only

    expect(await runner.runDue()).toBe(1);
    expect(await webhookTasks()).toEqual([expect.objectContaining({ status: 'COMPLETED' })]);
    const [processed] = await deliveries();
    expect(processed?.['event']).toBeUndefined(); // the comment's text is kept no longer than its work
    expect(processed?.['processedAt']).toEqual(clock.now());
  });

  it('does nothing more for a delivery Linear sends again', async () => {
    const deliveryId = randomUUID();
    const body = comment();
    await deliver(body, { deliveryId }).expect(200);
    await runner.runDue();

    await deliver(body, { deliveryId }).expect(200);
    await deliver(body, { deliveryId: deliveryId.toUpperCase() }).expect(200);

    expect(await deliveries()).toHaveLength(1);
    expect(await webhookTasks()).toHaveLength(1);
    expect(await runner.runDue()).toBe(0);
  });

  it('keeps a delivery whose id Linear spelled in mixed case under one lower-case id, which its task finds and processes', async () => {
    const deliveryId = randomUUID();
    const mixed = [...deliveryId].map((char, index) => (index % 2 === 0 ? char.toUpperCase() : char)).join('');
    await deliver(comment(), { deliveryId: mixed }).expect(200);

    expect(await deliveries()).toEqual([expect.objectContaining({ deliveryId })]);
    expect(await webhookTasks()).toEqual([expect.objectContaining({ payload: { deliveryId }, dedupeKey: `linear-webhook:${deliveryId}` })]);
    expect(await runner.runDue()).toBe(1);
    expect((await deliveries())[0]?.['processedAt']).toEqual(clock.now());

    await deliver(comment(), { deliveryId: deliveryId.toUpperCase() }).expect(200);
    expect(await deliveries()).toHaveLength(1);
  });

  it('schedules the work of a delivery recorded without its task again when Linear retries it', async () => {
    const deliveryId = randomUUID();
    await deliver(comment(), { deliveryId }).expect(200);
    await db().collection('scheduled_tasks').deleteMany({ type: 'linear.process-webhook' }); // the task was lost

    await deliver(comment(), { deliveryId }).expect(200);

    expect(await webhookTasks()).toEqual([expect.objectContaining({ status: 'PENDING', payload: { deliveryId } })]);
    expect(await runner.runDue()).toBe(1);
    expect((await deliveries())[0]?.['event']).toBeUndefined();
  });

  it('rejects a delivery with a bad signature, another secret or tampered bytes, keeping nothing', async () => {
    expectRejected(await deliver(comment(), { secret: 'another-secret' }));
    expectRejected(await deliver(comment(), { tamper: true }));
    expectRejected(await http.post(WEBHOOKS).set('content-type', 'application/json').set('linear-delivery', randomUUID()).send(JSON.stringify(comment())));

    expect(await deliveries()).toEqual([]);
    expect(await webhookTasks()).toEqual([]);
  });

  it('rejects a signed delivery older than a minute (a replay), keeping nothing', async () => {
    expectRejected(await deliver(comment({ webhookTimestamp: clock.now().getTime() - 61_000 })));

    expect(await deliveries()).toEqual([]);
  });

  it('answers a workspace no organization connected 200 and keeps nothing, so Linear neither retries nor disables the webhook', async () => {
    await deliver(comment({ organizationId: '0a0b0c0d-1a2b-4c3d-8e9f-0a1b2c3d4e5f' })).expect(200);

    expect(await deliveries()).toEqual([]);
    expect(await webhookTasks()).toEqual([]);
  });

  it("ignores the app's own changes when they come back", async () => {
    await deliver(comment({ actor: { id: linear.appActorId, type: 'user', name: 'Tasuke Desk' } })).expect(200);
    await deliver(comment({ actor: null, data: { id: randomUUID(), body: 'Posted by Tasuke', issueId: randomUUID(), userId: linear.appActorId } })).expect(200);

    expect(await deliveries()).toEqual([]);
    expect(await webhookTasks()).toEqual([]);
  });

  it("marks the connection REVOKED when Linear says the app was revoked from the workspace", async () => {
    const revoked = { action: 'revoked', type: 'OAuthApp', createdAt: clock.now().toISOString(), oauthClientId: CLIENT.clientId, organizationId: linear.workspace.id, webhookId: randomUUID(), webhookTimestamp: clock.now().getTime() };

    await deliver(revoked).expect(200);
    expect(await runner.runDue()).toBe(1);

    expect(await db().collection('linear_connections').find().toArray()).toEqual([expect.objectContaining({ status: 'REVOKED' })]);
    expect(await db().collection('outbox').countDocuments({ type: 'linear.connection-revoked' })).toBe(1);
    // A comment of the revoked workspace is no longer taken; the workspace still resolves to the organization while the connection is kept.
    await deliver(comment()).expect(200);
    expect(await deliveries()).toHaveLength(1);
    expect(await directory().collection('linear_workspace_tenants').countDocuments({ _id: linear.workspace.id } as never)).toBe(1);
  });

  it('forgets the workspace when the organization disconnects: its webhooks are then answered and dropped', async () => {
    expectOk(await app.get(DisconnectLinear).execute({ actor: root }));

    await deliver(comment()).expect(200);
    expect(await deliveries()).toEqual([]);
    expect(await directory().collection('linear_workspace_tenants').countDocuments()).toBe(0);
  });

  it('never stores the raw body, the signature or the e-mail of a Linear user outside the delivery it came in', async () => {
    await deliver(comment()).expect(200);
    await runner.runDue();

    const stored = JSON.stringify([await deliveries(), await webhookTasks(), await db().collection('outbox').find().toArray(), await directory().collection('linear_workspace_tenants').find().toArray()]);
    expect(stored).not.toContain(SECRET_EMAIL);
    expect(stored).not.toContain(SECRET_BODY);
    expect(stored).not.toContain(WEBHOOK_SECRET);
  });
});
