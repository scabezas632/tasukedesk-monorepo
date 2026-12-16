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
import { McpActionNotOfferedError, McpReplyNotOfferedError } from '../../domain/mcp-clients.errors.js';
import { SlackNotConnectedError, SlackSigningSecretMissingError } from '../../../slack/domain/slack.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MCP_ACTIONS, NO_MCP_ACTIONS } from '../../../shared/kernel/mcp-actions.js';
import { NO_MCP_CONTENT } from '../../../shared/kernel/mcp-content.js';
import { MCP_CLIENT_IDS } from '../mcp-client.js';
import { ConfigureMcpClients, GetMcpClients, MCP_CLIENTS_CONFIGURED, McpClientSwitch } from '../mcp-clients.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
/** An enabled client as the setting keeps and answers it: since ADR-0104 §7 with its four content permissions, off unless given. */
const entry = (client: 'slackbot' | 'claude' | 'chatgpt' | 'cursor' | 'gemini' | 'mcp-remote', flags: Partial<typeof NO_MCP_CONTENT & typeof NO_MCP_ACTIONS> = {}) => ({ client, ...NO_MCP_CONTENT, ...NO_MCP_ACTIONS, ...flags });
/** ADR-0103 §6: Claude needs nothing of the installation (ADR-0037: no Slack), so it is always available. */
const CLAUDE_OFF = { client: 'claude', enabled: false, available: true, unavailableReason: null } as const;
/** ADR-0132 §1: ChatGPT, Cursor and Gemini need nothing of the installation either (ADR-0037), and are off by default. */
const OTHER_OAUTH_OFF = [
  { client: 'chatgpt', enabled: false, available: true, unavailableReason: null },
  { client: 'cursor', enabled: false, available: true, unavailableReason: null, preRegisteredClientId: 'tasuke-cursor' },
  { client: 'gemini', enabled: false, available: true, unavailableReason: null, preRegisteredClientId: 'tasuke-gemini-cli' },
  { client: 'mcp-remote', enabled: false, available: true, unavailableReason: null, preRegisteredClientId: 'tasuke-mcp-remote' },
] as const;
/** ADR-0132 §3: only the clients configured by hand carry a public client id in the catalog; ChatGPT (CIMD) and the others carry none. */
const PRE_REGISTERED = { chatgpt: undefined, cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli', 'mcp-remote': 'tasuke-mcp-remote' } as const;
const standingOf = (client: keyof typeof PRE_REGISTERED, enabled: boolean) => ({ client, enabled, available: true, unavailableReason: null, ...(PRE_REGISTERED[client] === undefined ? {} : { preRegisteredClientId: PRE_REGISTERED[client] }) });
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

  it('lists the clients of ADR-0132 after Claude, in this order', () => {
    expect(MCP_CLIENT_IDS).toEqual(['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote']);
  });

  it.each(['chatgpt', 'cursor', 'gemini', 'mcp-remote'] as const)('lets a TENANT_ADMIN enable %s without Slack (ADR-0037), off until then, each with its four content flags off', async (client) => {
    slack.connected = false;
    expect(expectOk(await get.execute({ actor: admin })).catalog.find((standing) => standing.client === client)).toEqual(standingOf(client, false));
    const view = expectOk(await configure.execute({ actor: admin, clients: [{ client }] }));
    expect(view.clients).toEqual([entry(client)]);
    expect(view.catalog.find((standing) => standing.client === client)).toEqual(standingOf(client, true));
    expectErr(await configure.execute({ actor: productAdmin, clients: [{ client }] }), InsufficientRoleError);
    expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry(client)] }]);
  });

  it('keeps the clients in the order of the list, each once, whatever order the request names them', async () => {
    const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'gemini' }, { client: 'chatgpt', conversation: true }, { client: 'claude' }] }));
    expect(view.clients).toEqual([entry('claude'), entry('chatgpt', { conversation: true }), entry('gemini')]);
  });

  describe('the reply permission of a client (ADR-0153 §5, §6)', () => {
    it('is off for an entry that does not say it, kept and recorded only when a TENANT_ADMIN turns it on', async () => {
      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', conversation: true }] })).clients).toEqual([entry('claude', { conversation: true })]);
      expect(await new McpClientSwitch(settings).replyAllowed('claude')).toBe(false);

      const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', conversation: true, reply: true }] }));

      expect(view.clients).toEqual([entry('claude', { conversation: true, reply: true })]);
      expect(settings.clients?.clients).toEqual([entry('claude', { conversation: true, reply: true })]);
      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('claude', { conversation: true })] }, { clients: [entry('claude', { conversation: true, reply: true })] }]);
      expect(await new McpClientSwitch(settings).replyAllowed('claude')).toBe(true);
      expect(await new McpClientSwitch(settings).replyAllowed('chatgpt')).toBe(false);
    });

    it('is a change of its own: only the reply flag turning on records an event, and turning it off cuts the next call', async () => {
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', reply: true }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', reply: true }] }));
      expect(events.events).toHaveLength(2);

      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expect(events.events).toHaveLength(3);
      expect(await new McpClientSwitch(settings).replyAllowed('claude')).toBe(false);
    });

    it('is refused for Slackbot (§6: OAuth clients only): nothing is kept or recorded, even when Slackbot is already enabled', async () => {
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', reply: true }] }), McpReplyNotOfferedError);
      expect([settings.clients, events.events]).toEqual([undefined, []]);

      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', reply: true }, { client: 'claude', reply: true }] }), McpReplyNotOfferedError);
      expect(events.events).toHaveLength(1);
      expect(await new McpClientSwitch(settings).replyAllowed('slackbot')).toBe(false);
    });

    it('is decided by the TENANT_ADMIN only, before anything else is looked at', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot', reply: true }] }), InsufficientRoleError);
    });
  });

  describe('the attachments permission of a client (ADR-0157 §1)', () => {
    it('is off for an entry that does not say it, and is kept, recorded and read only when a TENANT_ADMIN turns it on, apart from the other kinds', async () => {
      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', internalNotes: true }] })).clients).toEqual([entry('claude', { internalNotes: true })]);
      expect(await new McpClientSwitch(settings).contentAllowed('claude')).toEqual({ ...NO_MCP_CONTENT, internalNotes: true });

      const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', internalNotes: true, attachments: true }] }));

      expect(view.clients).toEqual([entry('claude', { internalNotes: true, attachments: true })]);
      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('claude', { internalNotes: true })] }, { clients: [entry('claude', { internalNotes: true, attachments: true })] }]);
      expect(await new McpClientSwitch(settings).contentAllowed('claude')).toEqual({ ...NO_MCP_CONTENT, internalNotes: true, attachments: true });
      expect(await new McpClientSwitch(settings).contentAllowed('chatgpt')).toEqual(NO_MCP_CONTENT);
    });

    it('is a change of its own: the same list records nothing, and turning it off cuts the next call', async () => {
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', attachments: true }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', attachments: true }] }));
      expect(events.events).toHaveLength(1);
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expect(events.events).toHaveLength(2);
      expect((await new McpClientSwitch(settings).contentAllowed('claude')).attachments).toBe(false);
    });

    it('is refused for Slackbot like the actions of ADR-0156 §9, even when Slackbot is already enabled: nothing is kept or recorded', async () => {
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', attachments: true }] }), McpActionNotOfferedError);
      expect([settings.clients, events.events]).toEqual([undefined, []]);

      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', conversation: true }] }));
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', attachments: true }, { client: 'claude', attachments: true }] }), McpActionNotOfferedError);
      expect(events.events).toHaveLength(1);
    });

    it('keeps accepting the four older kinds for Slackbot', async () => {
      const kinds = { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true };
      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', ...kinds }] })).clients).toEqual([entry('slackbot', kinds)]);
    });

    it('is decided by the TENANT_ADMIN only, before the Slackbot rule', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot', attachments: true }] }), InsufficientRoleError);
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'claude', attachments: true }] }), InsufficientRoleError);
    });

    it('answers it off for Slackbot even if the stored entry says otherwise, and reads an entry stored before ADR-0157 as off', async () => {
      settings.clients = { clients: [entry('slackbot', { conversation: true, attachments: true }), { client: 'claude', conversation: true } as never], updatedAt: new Date(), updatedBy: admin.agentId };
      const clients = new McpClientSwitch(settings);
      expect(await clients.contentAllowed('slackbot')).toEqual({ ...NO_MCP_CONTENT, conversation: true });
      expect(await clients.contentAllowed('claude')).toEqual({ ...NO_MCP_CONTENT, conversation: true });
    });
  });

  describe('the action groups of a client (ADR-0156 §8, §9)', () => {
    const GROUPS = ['editTicket', 'internalNote', 'escalate', 'linearIssue'] as const;

    it.each(GROUPS)('keeps %s off for an entry that does not say it, and keeps and records it only when a TENANT_ADMIN turns it on, apart from reply and the others', async (group) => {
      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', reply: true }] })).clients).toEqual([entry('claude', { reply: true })]);
      expect(await new McpClientSwitch(settings).actionAllowed('claude', group)).toBe(false);

      const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', reply: true, [group]: true }] }));

      expect(view.clients).toEqual([entry('claude', { reply: true, [group]: true })]);
      expect(settings.clients?.clients).toEqual([entry('claude', { reply: true, [group]: true })]);
      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('claude', { reply: true })] }, { clients: [entry('claude', { reply: true, [group]: true })] }]);
      const clients = new McpClientSwitch(settings);
      expect(await clients.actionAllowed('claude', group)).toBe(true);
      expect(await clients.actionAllowed('chatgpt', group)).toBe(false);
      for (const other of MCP_ACTIONS.filter((action) => action !== group && action !== 'reply')) expect(await clients.actionAllowed('claude', other)).toBe(false);
      expect(await clients.actionAllowed('claude', 'reply')).toBe(true);
    });

    it('is a change of its own: turning a group on records an event, the same list records nothing, and turning it off cuts the next call', async () => {
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', escalate: true }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', escalate: true }] }));
      expect(events.events).toHaveLength(2);

      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expect(events.events).toHaveLength(3);
      expect(await new McpClientSwitch(settings).actionAllowed('claude', 'escalate')).toBe(false);
    });

    it.each(GROUPS)('refuses %s for Slackbot (§9: OAuth clients only), even when Slackbot is already enabled: nothing is kept or recorded', async (group) => {
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', [group]: true }] }), McpActionNotOfferedError);
      expect([settings.clients, events.events]).toEqual([undefined, []]);

      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', [group]: true }, { client: 'claude', [group]: true }] }), McpActionNotOfferedError);
      expect(events.events).toHaveLength(1);
      expect(await new McpClientSwitch(settings).actionAllowed('slackbot', group)).toBe(false);
    });

    it.each(GROUPS)('is never set by a PRODUCT_ADMIN: %s is refused for the role, before the Slackbot rule, keeping and recording nothing', async (group) => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'claude', [group]: true }] }), InsufficientRoleError);
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot', [group]: true }] }), InsufficientRoleError);
      expect([settings.clients, events.events]).toEqual([undefined, []]);
    });

    it('answers every action false for Slackbot, even if the stored entry says otherwise, and for a client that is not enabled', async () => {
      settings.clients = { clients: [entry('slackbot', { reply: true, editTicket: true, internalNote: true, escalate: true, linearIssue: true })], updatedAt: new Date(), updatedBy: admin.agentId };
      const clients = new McpClientSwitch(settings);
      for (const action of MCP_ACTIONS) {
        expect(await clients.actionAllowed('slackbot', action)).toBe(false);
        expect(await clients.actionAllowed('claude', action)).toBe(false);
      }
    });

    it('keeps refusing a reply on Slackbot with the reply error, as before ADR-0156', async () => {
      const refused = expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', reply: true }] }), McpReplyNotOfferedError);
      expect(refused).not.toBeInstanceOf(McpActionNotOfferedError);
    });

    it('reads an entry stored before ADR-0156, with only reply, as the four groups off', async () => {
      settings.clients = { clients: [{ client: 'claude', ...NO_MCP_CONTENT, reply: true } as never], updatedAt: new Date(), updatedBy: admin.agentId };
      const clients = new McpClientSwitch(settings);
      expect(await clients.replyAllowed('claude')).toBe(true);
      expect(await clients.actionAllowed('claude', 'reply')).toBe(true);
      expect(await clients.actionAllowed('claude', 'editTicket')).toBe(false);
      expect(expectOk(await get.execute({ actor: admin })).clients).toEqual([entry('claude', { reply: true })]);
    });

    it('is decided by the TENANT_ADMIN only, before anything else is looked at', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot', escalate: true }] }), InsufficientRoleError);
    });
  });

  it('enables no client while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ clients: [], updatedAt: null, catalog: [{ client: 'slackbot', enabled: false, available: true, unavailableReason: null }, CLAUDE_OFF, ...OTHER_OAUTH_OFF] });
  });

  it('is changed by the organization administrator, and the change is recorded with the list only', async () => {
    const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));

    expect(view).toEqual({ clients: [entry('slackbot')], updatedAt: clock.now(), catalog: [{ client: 'slackbot', enabled: true, available: true, unavailableReason: null }, CLAUDE_OFF, ...OTHER_OAUTH_OFF] });
    expect(expectOk(await get.execute({ actor: admin }))).toEqual(view);
    expect(settings.clients?.updatedBy).toBe(admin.type === 'AGENT' ? admin.agentId : '');
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: MCP_CLIENTS_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { clients: [entry('slackbot')] } });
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
    expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('slackbot')] }, { clients: [] }]);
    expect(expectOk(await get.execute({ actor: admin })).clients).toEqual([]);
  });

  it('keeps each client once, in a fixed order', async () => {
    const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }));

    expect(view.clients).toEqual([entry('slackbot')]);
    expect(events.events[0]?.payload).toEqual({ clients: [entry('slackbot')] });
  });

  describe('Slackbot needs the Slack app of the installation (ADR-0077 §8, ADR-0103 §6)', () => {
    beforeEach(() => {
      slack.connected = false;
    });

    it('says, for each known client, whether it is enabled and whether it can be, with the reason', async () => {
      expect(expectOk(await get.execute({ actor: admin })).catalog).toEqual([{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' }, CLAUDE_OFF, ...OTHER_OAUTH_OFF]);
    });

    it('lets Claude be enabled without Slack (ADR-0037, ADR-0103 §6)', async () => {
      const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expect([view.clients, view.catalog]).toEqual([[entry('claude')], [{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' }, { ...CLAUDE_OFF, enabled: true }, ...OTHER_OAUTH_OFF]]);
    });

    it('is not enabled while Slack is not connected: nothing is kept or recorded', async () => {
      expectErr(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }), SlackNotConnectedError);

      expect(settings.clients).toBeUndefined();
      expect(events.events).toHaveLength(0);
    });

    it('is enabled once Slack is connected, and the change is recorded', async () => {
      slack.connected = true;

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] })).clients).toEqual([entry('slackbot')]);
      expect(events.events).toHaveLength(1);
    });

    it('stays enabled when Slack is disconnected later, shown as enabled but not available, and can always be disabled', async () => {
      slack.connected = true;
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
      slack.connected = false;

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] })).catalog).toEqual([
        { client: 'slackbot', enabled: true, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' },
        CLAUDE_OFF,
        ...OTHER_OAUTH_OFF,
      ]);
      expect(events.events).toHaveLength(1);

      expect(expectOk(await configure.execute({ actor: admin, clients: [] })).clients).toEqual([]);
      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('slackbot')] }, { clients: [] }]);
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
      expect(expectOk(await get.execute({ actor: admin })).catalog).toEqual([{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' }, CLAUDE_OFF, ...OTHER_OAUTH_OFF]);

      slack.signingSecretSaved = true;
      expect(expectOk(await get.execute({ actor: admin })).catalog).toEqual([{ client: 'slackbot', enabled: false, available: true, unavailableReason: null }, CLAUDE_OFF, ...OTHER_OAUTH_OFF]);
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
        ...OTHER_OAUTH_OFF,
      ]);
      expect(expectOk(await configure.execute({ actor: admin, clients: [] })).clients).toEqual([]);
      expect(events.events).toHaveLength(2);
    });

    it('refuses who may not change it before it looks at the signing secret (golden rule 9 first)', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'slackbot' }] }), InsufficientRoleError);
    });
  });

  describe('the content permissions of each client (ADR-0104 §7)', () => {
    it('are off, kind by kind, for a client enabled without them, and for an entry stored before ADR-0104', async () => {
      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] })).clients).toEqual([entry('claude')]);

      settings.clients = { clients: [{ client: 'claude' } as never], updatedAt: clock.now(), updatedBy: 'x' };
      expect(expectOk(await get.execute({ actor: admin })).clients).toEqual([entry('claude')]);
    });

    it('are set by the organization administrator, each kind on its own, and recorded with the list', async () => {
      const view = expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', internalNotes: true }, { client: 'claude', conversation: true, ticketData: true }] }));

      expect(view.clients).toEqual([entry('slackbot', { internalNotes: true }), entry('claude', { conversation: true, ticketData: true })]);
      expect(expectOk(await get.execute({ actor: admin })).clients).toEqual(view.clients);
      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('slackbot', { internalNotes: true }), entry('claude', { conversation: true, ticketData: true })] }]);
    });

    it('are a change of the list on their own: turning one on or off is kept and recorded, the same ones record nothing', async () => {
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', escalationDialogue: true }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', escalationDialogue: true }] }));
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] }));

      expect(events.events.map((event) => event.payload)).toEqual([{ clients: [entry('claude')] }, { clients: [entry('claude', { escalationDialogue: true })] }, { clients: [entry('claude')] }]);
    });

    it('lets the permissions of an enabled Slackbot change while Slack is disconnected: only enabling it needs Slack', async () => {
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot' }] }));
      slack.connected = false;

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'slackbot', conversation: true }] })).clients).toEqual([entry('slackbot', { conversation: true })]);
    });

    it('go away with the client: disabling it and enabling it again starts with every kind off', async () => {
      expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude', internalNotes: true }] }));
      expectOk(await configure.execute({ actor: admin, clients: [] }));

      expect(expectOk(await configure.execute({ actor: admin, clients: [{ client: 'claude' }] })).clients).toEqual([entry('claude')]);
    });

    it('are never changed by a product administrator', async () => {
      expectErr(await configure.execute({ actor: productAdmin, clients: [{ client: 'claude', conversation: true }] }), InsufficientRoleError);
      expect(settings.clients).toBeUndefined();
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

    await settings.configureMcpClients([entry('slackbot')], new Date('2026-11-07T12:00:00.000Z'), admin.type === 'AGENT' ? admin.agentId : '');
    expect(await enabled.isEnabled('slackbot')).toBe(true);

    await settings.configureMcpClients([], new Date('2026-11-07T12:01:00.000Z'), admin.type === 'AGENT' ? admin.agentId : '');
    expect(await enabled.isEnabled('slackbot')).toBe(false);
  });

  it('tells the MCP side which kinds of content an enabled client may receive (ADR-0104 §7), none for a client that is not enabled', async () => {
    const settings = new InMemoryIntegrationSettings();
    const switches = new McpClientSwitch(settings);
    expect(await switches.contentAllowed('claude')).toEqual(NO_MCP_CONTENT);

    await settings.configureMcpClients([entry('claude', { conversation: true, internalNotes: true })], new Date('2026-11-25T12:00:00.000Z'), 'x');
    expect(await switches.contentAllowed('claude')).toEqual({ ...NO_MCP_CONTENT, conversation: true, internalNotes: true });
    expect(await switches.contentAllowed('slackbot')).toEqual(NO_MCP_CONTENT);
  });
});
