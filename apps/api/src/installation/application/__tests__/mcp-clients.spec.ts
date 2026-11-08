import { MCP_CLIENT_IDS as WIRE_MCP_CLIENT_IDS } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlackConnection } from '../../../../test/fakes/fake-slack-connection.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryIntegrationSettings } from '../../../../test/in-memory/in-memory-integration-settings.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SlackNotConnectedError, SlackSigningSecretMissingError } from '../../../slack/domain/slack.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MCP_CLIENT_IDS } from '../mcp-client.js';
import { ConfigureMcpClients, GetMcpClients, MCP_CLIENTS_CONFIGURED, McpClientSwitch } from '../mcp-clients.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
/** ADR-0103 §6: Claude needs nothing of the installation (ADR-0037: no Slack), so it is always available. */
const CLAUDE_OFF = { client: 'claude', enabled: false, available: true, unavailableReason: null } as const;
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000k1', scopes: ['tickets:read'] };

/** ADR-0103 §6: the organization's list of enabled MCP clients, none without a document; only a TENANT_ADMIN changes it, every real change audited. */
describe('the MCP clients setting', () => {
  let clock: FakeClock;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let slack: FakeSlackConnection;
  let get: GetMcpClients;
  let configure: ConfigureMcpClients;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    // Slack is connected unless a test says otherwise: only the rule of Slackbot below depends on it.
    slack = new FakeSlackConnection(true);
    get = new GetMcpClients(settings, slack);
    configure = new ConfigureMcpClients(settings, slack, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('knows the same clients as the contract', () => {
    expect(MCP_CLIENT_IDS).toEqual(WIRE_MCP_CLIENT_IDS);
  });

  it('enables no client while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ clients: [], updatedAt: null, catalog: [{ client: 'slackbot', enabled: false, available: true, unavailableReason: null }, CLAUDE_OFF] });
  });

  it('is changed by the organization administrator, and the change is recorded with the list only', async () => {
    const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));

    expect(view).toEqual({ clients: [{ client: 'slackbot' }], updatedAt: clock.now(), catalog: [{ client: 'slackbot', enabled: true, available: true, unavailableReason: null }, CLAUDE_OFF] });
    expect(expectOk(await get.execute({ actor: admin }))).toEqual(view);
    expect(settings.clients?.updatedBy).toBe(admin.type === 'AGENT' ? admin.agentId : '');
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: MCP_CLIENTS_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { clients: [{ client: 'slackbot' }] } });
  });

  it('never touches the message content in integrations', async () => {
    expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));

    expect(settings.setting).toBeUndefined();
  });

  it('records nothing when the list does not change (no document already enables none)', async () => {
    expectOk(await configure.execute({ actor: admin, clients: [] }));
    expect(events.events).toHaveLength(0);
    expect(settings.clients).toBeUndefined();

    expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
    clock.advance({ minutes: 5 });
    const unchanged = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
    expect(unchanged.updatedAt).not.toEqual(clock.now());
    expect(events.events).toHaveLength(1);

    expectOk(await configure.execute({ actor: admin, clients: [] }));
    expect(events.events.map((event) => event.payload)).toEqual([{ clients: [{ client: 'slackbot' }] }, { clients: [] }]);
    expect(expectOk(await get.execute({ actor: admin })).clients).toEqual([]);
  });

  it('keeps each client once, in a fixed order', async () => {
    const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }));

    expect(view.clients).toEqual([{ client: 'slackbot' }]);
    expect(events.events[0]?.payload).toEqual({ clients: [{ client: 'slackbot' }] });
  });

  describe('Slackbot needs the Slack app of the installation (ADR-0077 §8, ADR-0103 §6)', () => {
    beforeEach(() => {
      slack.connected = false;
    });

    it('says, for each known client, whether it is enabled and whether it can be, with the reason', async () => {
      expect(expectOk(await get.execute({ actor: admin })).catalog).toEqual([{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' }, CLAUDE_OFF]);
    });

    it('lets Claude be enabled without Slack (ADR-0037, ADR-0103 §6)', async () => {
      const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expect([view.clients, view.catalog]).toEqual([[{ client: 'claude' }], [{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' }, { ...CLAUDE_OFF, enabled: true }]]);
    });

    it('is not enabled while Slack is not connected: nothing is kept or recorded', async () => {
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }), SlackNotConnectedError);

      expect(settings.clients).toBeUndefined();
      expect(events.events).toHaveLength(0);
    });

    it('is enabled once Slack is connected, and the change is recorded', async () => {
      slack.connected = true;

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] })).clients).toEqual([{ client: 'slackbot' }]);
      expect(events.events).toHaveLength(1);
    });

    it('stays enabled when Slack is disconnected later, shown as enabled but not available, and can always be disabled', async () => {
      slack.connected = true;
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
      slack.connected = false;

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] })).catalog).toEqual([
        { client: 'slackbot', enabled: true, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' },
        CLAUDE_OFF,
      ]);
      expect(events.events).toHaveLength(1);

      expect(expectOk(await configure.execute({ actor: admin, clients: [] })).clients).toEqual([]);
      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [{ client: 'slackbot' }] }, { clients: [] }]);
    });

    it('refuses who may not change it before it looks at Slack (golden rule 9 first)', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot' }] }), InsufficientRoleError);
    });
  });

  /** ADR-0077 §5: «Sin él, el MCP no se puede encender»; the Slack connection is checked first, then the signing secret. */
  describe('Slackbot needs the signing secret of the Slack app (ADR-0077 §5)', () => {
    beforeEach(() => {
      slack.connected = true;
      slack.signingSecretSaved = false;
    });

    it('says it is not available until the signing secret is saved', async () => {
      expect(expectOk(await get.execute({ actor: admin })).catalog).toEqual([{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' }, CLAUDE_OFF]);

      slack.signingSecretSaved = true;
      expect(expectOk(await get.execute({ actor: admin })).catalog).toEqual([{ client: 'slackbot', enabled: false, available: true, unavailableReason: null }, CLAUDE_OFF]);
    });

    it('is not enabled without the signing secret: nothing is kept or recorded', async () => {
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }), SlackSigningSecretMissingError);

      expect(settings.clients).toBeUndefined();
      expect(events.events).toHaveLength(0);
    });

    it('says Slack is not connected, before the signing secret, when neither is there', async () => {
      slack.connected = false;

      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }), SlackNotConnectedError);
      expect(expectOk(await get.execute({ actor: admin })).catalog[0]?.unavailableReason).toBe('SLACK_NOT_CONNECTED');
    });

    it('stays enabled when the signing secret is gone later, and can always be disabled', async () => {
      slack.signingSecretSaved = true;
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
      slack.signingSecretSaved = false;

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] })).catalog).toEqual([
        { client: 'slackbot', enabled: true, available: false, unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' },
        CLAUDE_OFF,
      ]);
      expect(expectOk(await configure.execute({ actor: admin, clients: [] })).clients).toEqual([]);
      expect(events.events).toHaveLength(2);
    });

    it('refuses who may not change it before it looks at the signing secret (golden rule 9 first)', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot' }] }), InsufficientRoleError);
    });
  });

  it('is read, never changed, by a product administrator (golden rule 9: decided here)', async () => {
    expectOk(await get.execute({ actor: productAdmin }));

    expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot' }] }), InsufficientRoleError);
    expect(settings.clients).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it.each([
    ['an agent without administration', agent],
    ['a service', service],
  ])('is neither read nor changed by %s', async (_, actor) => {
    expectErr(await get.execute({ actor }), InsufficientRoleError);
    expectErr(await configure.execute({ actor, clients: [{ client: 'slackbot' }] }), InsufficientRoleError);
    expect(events.events).toHaveLength(0);
  });
});

/** ADR-0103 §3 and §6: a gate reads, on every call, whether its client is enabled; it is no actor's read, so no role is asked. */
describe('the MCP client switch of a gate', () => {
  it('is off while the organization never set the list, and follows each change', async () => {
    const settings = new InMemoryIntegrationSettings();
    const enabled = new McpClientSwitch(settings);
    expect(await enabled.isEnabled('slackbot')).toBe(false);

    await settings.configureMcpClients([{ client: 'slackbot' }], new Date('2026-11-07T12:00:00.000Z'), admin.type === 'AGENT' ? admin.agentId : '');
    expect(await enabled.isEnabled('slackbot')).toBe(true);

    await settings.configureMcpClients([], new Date('2026-11-07T12:01:00.000Z'), admin.type === 'AGENT' ? admin.agentId : '');
    expect(await enabled.isEnabled('slackbot')).toBe(false);
  });
});
