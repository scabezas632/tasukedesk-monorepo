import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SlackDirectMessagesSetting, SlackDirectMessagesSettings } from '../ports/integration-settings.js';
import { ChangeSlackDirectMessages, GetSlackDirectMessages, SLACK_DIRECT_MESSAGES_CHANGED, SlackDirectMessagesSwitch } from '../slack-direct-messages-setting.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };

/** What the setting needs of the settings port, in memory (the real one is `MongoIntegrationSettings`, covered by its own spec). */
class InMemorySlackDirectMessagesSettings implements SlackDirectMessagesSettings {
  stored: SlackDirectMessagesSetting | undefined;

  slackDirectMessages(): Promise<SlackDirectMessagesSetting | undefined> {
    return Promise.resolve(this.stored);
  }

  configureSlackDirectMessages(enabled: boolean, at: Date, agentId: string): Promise<void> {
    this.stored = { enabled, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }
}

/** ADR-0140 §5: «Mensajes directos» of the organization, off while it was never set; only a TENANT_ADMIN changes it, and the change is audited. */
describe('the Slack direct messages setting', () => {
  let clock: FakeClock;
  let settings: InMemorySlackDirectMessagesSettings;
  let events: InMemoryEventRecorder;
  let get: GetSlackDirectMessages;
  let change: ChangeSlackDirectMessages;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemorySlackDirectMessagesSettings();
    events = new InMemoryEventRecorder();
    get = new GetSlackDirectMessages(settings);
    change = new ChangeSlackDirectMessages(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('is off while the organization never set it, for the administrator and for the system', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ enabled: false, updatedAt: null });
    expect(await new SlackDirectMessagesSwitch(settings).isOn()).toBe(false);
  });

  it('is turned on by the organization administrator, and the change is recorded with the new value only', async () => {
    const view = expectOk(await change.execute({ actor: admin, enabled: true }));

    expect(view).toEqual({ enabled: true, updatedAt: clock.now() });
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ enabled: true, updatedAt: clock.now() });
    expect(await new SlackDirectMessagesSwitch(settings).isOn()).toBe(true);
    expect(settings.stored?.updatedBy).toBe('00000000-0000-7000-8000-00000000ad01');
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: SLACK_DIRECT_MESSAGES_CHANGED, aggregateType: 'IntegrationSettings', aggregateId: TEST_TENANT_ID, productId: null, payload: { enabled: true }, actor: { type: 'AGENT', id: admin.type === 'AGENT' ? admin.agentId : '' } });
    expect(SLACK_DIRECT_MESSAGES_CHANGED).toBe('installation.slack-direct-messages-changed');
  });

  it('is turned off again, and the system reads the value in force at each call (never cached)', async () => {
    const switchOf = new SlackDirectMessagesSwitch(settings);
    expectOk(await change.execute({ actor: admin, enabled: true }));
    expect(await switchOf.isOn()).toBe(true);
    expectOk(await change.execute({ actor: admin, enabled: false }));
    expect(await switchOf.isOn()).toBe(false);
    expect(events.events.map((event) => event.payload)).toEqual([{ enabled: true }, { enabled: false }]);
  });

  it('records nothing when the value does not change (off without a document is already off)', async () => {
    expectOk(await change.execute({ actor: admin, enabled: false }));
    expect(events.events).toHaveLength(0);
    expect(settings.stored).toBeUndefined();

    expectOk(await change.execute({ actor: admin, enabled: true }));
    expectOk(await change.execute({ actor: admin, enabled: true }));
    expect(events.events).toHaveLength(1);
  });

  it('is read by a product administrator, who never changes it', async () => {
    expect(expectOk(await get.execute({ actor: productAdmin }))).toEqual({ enabled: false, updatedAt: null });
    expectErr(await change.execute({ actor: productAdmin, enabled: true }), InsufficientRoleError);
    expect(settings.stored).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it('is neither read nor changed by an agent without administration', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await change.execute({ actor: agent, enabled: true }), InsufficientRoleError);
    expect(settings.stored).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });
});
