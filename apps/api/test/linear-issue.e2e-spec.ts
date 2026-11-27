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
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const PANEL = 'https://desk.example.com';
const PROJECT = FAKE_LINEAR_TEAM.projects[0]?.id ?? null;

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

  it('creates nothing for a ticket of a product without a link, nor while the organization is not connected', async () => {
    await openTicket();
    await settle();
    await connect();
    await openTicket(w.productB);
    await settle();

    expect(linear.issues).toEqual([]);
    expect(await w.connection.collection('linear_ticket_issues').countDocuments()).toBe(0);
  });
});
