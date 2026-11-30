import { randomBytes } from 'node:crypto';
import { linearTicketIssueStateSchema, problemDetailsSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CompleteLinearConnection, StartLinearConnection } from '../src/linear/application/linear-connection.js';
import { ConfigureLinearProductLink } from '../src/linear/application/linear-product-link.js';
import type { LinearContentSwitches } from '../src/linear/domain/linear-product-link.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const PANEL = 'https://desk.example.com';
const PROJECT = FAKE_LINEAR_TEAM.projects[0]?.id ?? null;

function expectProblem(res: request.Response, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(problemDetailsSchema.parse(res.body).code).toBe(code);
}

/**
 * ADR-0124 §2 through the real app and a fake of Linear: a ticket opened in a linked product gets its Linear issue through the outbox and the scheduler, in
 * the link's team and project, with the panel link in the description and as a link attachment, and never the requester's e-mail (golden rule 7).
 */
describe('Linear issues of tickets', () => {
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
    await Promise.all(['linear_connections', 'linear_connection_attempts', 'linear_product_links', 'linear_ticket_issues', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    linear.issues.length = 0;
    linear.attachments.length = 0;
    linear.loseNextIssueCreateAnswer = undefined;
  });

  /** The organization administrator connects the workspace through the fake's consent screen. */
  const connect = async (): Promise<void> => {
    const { authorizationUrl } = expectOk(await w.app.get(StartLinearConnection).execute({ actor: admin }));
    expectOk(await w.app.get(CompleteLinearConnection).execute({ actor: admin, ...linear.consent(authorizationUrl) }));
  };
  const linkProductA = async (content: LinearContentSwitches = { publicMessages: false, internalNotes: false }): Promise<void> => {
    expectOk(
      await w.app.get(ConfigureLinearProductLink).execute({ actor: adminOf(w.productA), productId: w.productA, teamId: FAKE_LINEAR_TEAM.id, projectId: PROJECT, commentMode: 'INTERNAL_NOTE', content, statusesFromLinear: [], statusesToLinear: [] }),
    );
  };
  const openTicket = async (productKey = w.productA): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer({}, productKey, productKey === w.productA ? 'A' : 'B')).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
    await runner.runDue();
  };
  const stored = (ticketId: string) => w.connection.collection('linear_ticket_issues').findOne({ ticketId: toBinary(ticketId) });

  it("creates the issue of a new ticket of a linked product, in the link's team and project, with the panel link pinned", async () => {
    await connect();
    await linkProductA();

    const ticketId = await openTicket();
    await settle();

    const url = `${PANEL}/inbox/${ticketId}?product=${w.productA}`;
    expect(linear.issues).toEqual([expect.objectContaining({ teamId: FAKE_LINEAR_TEAM.id, projectId: PROJECT, identifier: 'ENG-1' })]);
    expect(linear.issues[0]?.title).toMatch(/^AAA-\d+/);
    expect(linear.issues[0]?.description).toContain(`[Abrir el ticket en Tasuke Desk](${url})`);
    expect(linear.issues[0]?.description).toContain(SECRET_NAME);
    expect(linear.attachments).toEqual([{ issueId: linear.issues[0]?.id, url, title: expect.stringMatching(/^AAA-\d+ en Tasuke Desk$/) as unknown, subtitle: 'Product AAA' }]);
    expect(await stored(ticketId)).toMatchObject({ status: 'CREATED', identifier: 'ENG-1', linearIssueId: linear.issues[0]?.id, workspaceId: linear.workspace.id, teamId: FAKE_LINEAR_TEAM.id });
    expect(JSON.stringify(linear.issues)).not.toContain(SECRET_EMAIL);
    expect(JSON.stringify(linear.issues)).not.toContain(SECRET_BODY);
  });

  it('adds the first message when the product sends public messages, still without the requester e-mail', async () => {
    await connect();
    await linkProductA({ publicMessages: true, internalNotes: false });

    await openTicket();
    await settle();

    expect(linear.issues[0]?.description).toContain('Primer mensaje');
    expect(linear.issues[0]?.description).toContain('Canary body: my card ends in 4242');
    expect(JSON.stringify(linear.issues)).not.toContain(SECRET_EMAIL);
  });

  it('creates nothing for a ticket of a product without a link', async () => {
    await connect();
    await openTicket(w.productB);
    await settle();

    expect(linear.issues).toEqual([]);
    expect(await w.connection.collection('linear_ticket_issues').countDocuments()).toBe(0);
  });

  it('creates nothing for a ticket of a linked product once the organization disconnected (review R3-e2e-not-connected-unproved)', async () => {
    await connect();
    await linkProductA();
    await w.connection.collection('linear_connections').deleteMany({});

    await openTicket();
    await settle();

    expect(linear.issues).toEqual([]);
    expect(await w.connection.collection('linear_ticket_issues').countDocuments()).toBe(0);
  });

  it("lists the organization's linked products to its administrator only, for its «Linear» page", async () => {
    await connect();
    await linkProductA();
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));

    const listed = (await w.as(w.http.get('/v1/integrations/linear/product-links'), w.agent(w.root)).expect(200)).body as unknown;
    expect(listed).toStrictEqual({ items: [{ productId: w.productA, team: { id: FAKE_LINEAR_TEAM.id, name: FAKE_LINEAR_TEAM.name, key: FAKE_LINEAR_TEAM.key }, project: { id: PROJECT, name: expect.any(String) as unknown }, commentMode: 'INTERNAL_NOTE', workspaceMismatch: false }] });
    const refused = await w.as(w.http.get('/v1/integrations/linear/product-links'), w.agent(w.ada)).expect(403);
    expect((refused.body as { code: string }).code).toBe('INSUFFICIENT_ROLE');
  });

  describe('«Crear issue en Linear» for an older ticket', () => {
    const path = (ticketId: string) => `/v1/tickets/${ticketId}/linear-issue`;

    it('lets an agent who works the ticket create its issue once: asking again answers the same issue', async () => {
      const ticketId = await openTicket(); // before the product was linked: no issue of its own
      await settle();
      await connect();
      await linkProductA();
      expect(linearTicketIssueStateSchema.parse((await w.http.get(path(ticketId)).set(w.agent(w.ada)).expect(200)).body)).toEqual({ linked: false, issue: null, previous: null, creatable: true });

      const createdBody: unknown = (await w.http.post(path(ticketId)).set(w.agent(w.ada)).expect(201)).body;
      const againBody: unknown = (await w.http.post(path(ticketId)).set(w.agent(w.sam)).expect(200)).body;
      // The raw bodies, before any schema strips a key: exactly what GET projects, never Linear's id (review R3-post-issue-passthrough).
      expect(createdBody).toStrictEqual({ linked: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, previous: null, creatable: false });
      expect(againBody).toStrictEqual(createdBody);
      expect(JSON.stringify(createdBody)).not.toContain(linear.issues[0]?.id ?? 'no issue');
      const created = linearTicketIssueStateSchema.parse(createdBody);
      const again = linearTicketIssueStateSchema.parse(againBody);

      expect(created).toEqual({ linked: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, previous: null, creatable: false });
      expect(again).toEqual(created);
      expect(linear.issues).toHaveLength(1);
      expect(linear.attachments).toEqual([expect.objectContaining({ issueId: linear.issues[0]?.id, url: `${PANEL}/inbox/${ticketId}?product=${w.productA}` })]);
      expect(linearTicketIssueStateSchema.parse((await w.http.get(path(ticketId)).set(w.agent(w.ada)).expect(200)).body)).toEqual(created);
      expect(await stored(ticketId)).toMatchObject({ status: 'CREATED', requestedBy: toBinary(w.ada) });
    });

    it('answers not found to an agent who may not see the ticket, creating nothing', async () => {
      await connect();
      const ticketId = await openTicket();
      await linkProductA();

      expectProblem(await w.http.post(path(ticketId)).set(w.agent(w.bob)), 404, 'TICKET_NOT_FOUND');
      expectProblem(await w.http.get(path(ticketId)).set(w.agent(w.bob)), 404, 'TICKET_NOT_FOUND');
      expect(linear.issues).toEqual([]);
    });

    it('lets a read-only VIEWER of the product see the issue, but refuses them to create it with 403 LINEAR_ISSUE_NOT_ALLOWED', async () => {
      const { agentId: viewer } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Vera Viewer' }));
      expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: viewer, productId: w.productA, role: 'VIEWER' }));
      const asViewer = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(viewer, TEST_TENANT_ID)).accessToken}` };
      await connect();
      await linkProductA();
      const ticketId = await openTicket();

      expectProblem(await w.http.post(path(ticketId)).set(asViewer), 403, 'LINEAR_ISSUE_NOT_ALLOWED');
      expect(linear.issues).toEqual([]);
      expect(await stored(ticketId)).toBeNull();
      await settle();
      expect(linearTicketIssueStateSchema.parse((await w.http.get(path(ticketId)).set(asViewer).expect(200)).body)).toEqual({ linked: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, previous: null, creatable: false });
    });

    it('says why a ticket cannot have an issue: its product has no link, or the organization no connection', async () => {
      const ticketId = await openTicket();

      expectProblem(await w.http.post(path(ticketId)).set(w.agent(w.ada)), 409, 'LINEAR_NOT_CONNECTED');
      await connect();
      expectProblem(await w.http.post(path(ticketId)).set(w.agent(w.ada)), 409, 'LINEAR_PRODUCT_NOT_LINKED');
      expect(linear.issues).toEqual([]);
    });

    it('answers 503 while Linear cannot be asked, and creates the issue once on the next try', async () => {
      const ticketId = await openTicket();
      await connect();
      await linkProductA();
      linear.loseNextIssueCreateAnswer = 503;

      expectProblem(await w.http.post(path(ticketId)).set(w.agent(w.ada)), 503, 'LINEAR_UNAVAILABLE');
      await w.http.post(path(ticketId)).set(w.agent(w.ada)).expect(201);

      expect(linear.issues).toHaveLength(1);
    });
  });
});
