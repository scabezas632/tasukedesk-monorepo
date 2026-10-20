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
import { ConfigureIntegrationContent, GetIntegrationContent, INTEGRATION_CONTENT_CONFIGURED, IntegrationContentSwitch } from '../integration-content.js';
import type { IntegrationContentSetting, IntegrationSettings } from '../ports/integration-settings.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };

class InMemoryIntegrationSettings implements IntegrationSettings {
  setting: IntegrationContentSetting | undefined;
  contentInIntegrations = (): Promise<IntegrationContentSetting | undefined> => Promise.resolve(this.setting);
  configureContentInIntegrations = (enabled: boolean, at: Date, agentId: string): Promise<void> => {
    this.setting = { enabled, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  };
}

/** ADR-0070 §5, §8: «Mostrar el contenido de los mensajes en las integraciones», per organization, off without a document; only a TENANT_ADMIN changes it. */
describe('the integration content setting', () => {
  let clock: FakeClock;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let get: GetIntegrationContent;
  let configure: ConfigureIntegrationContent;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    get = new GetIntegrationContent(settings);
    configure = new ConfigureIntegrationContent(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('is off while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ enabled: false, updatedAt: null });
    expect(await new IntegrationContentSwitch(settings).isOn()).toBe(false);
  });

  it('is turned on by the organization administrator, and the change is recorded with the new value only', async () => {
    const view = expectOk(await configure.execute({ actor: admin, enabled: true }));

    expect(view).toEqual({ enabled: true, updatedAt: clock.now() });
    expect(await new IntegrationContentSwitch(settings).isOn()).toBe(true);
    expect(settings.setting?.updatedBy).toBe('00000000-0000-7000-8000-00000000ad01');
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: INTEGRATION_CONTENT_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { enabled: true } });
  });

  it('records nothing when the value does not change (off without a document is already off)', async () => {
    expectOk(await configure.execute({ actor: admin, enabled: false }));
    expect(events.events).toHaveLength(0);
    expect(settings.setting).toBeUndefined();

    expectOk(await configure.execute({ actor: admin, enabled: true }));
    expectOk(await configure.execute({ actor: admin, enabled: true }));
    expect(events.events).toHaveLength(1);

    expectOk(await configure.execute({ actor: admin, enabled: false }));
    expect(events.events.map((event) => event.payload)).toEqual([{ enabled: true }, { enabled: false }]);
  });

  it('is read, never changed, by a product administrator (golden rule 9: decided here)', async () => {
    expectOk(await get.execute({ actor: productAdmin }));

    expectErr(await configure.execute({ actor: productAdmin, enabled: true }), InsufficientRoleError);
    expect(settings.setting).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it('is neither read nor changed by an agent without administration', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await configure.execute({ actor: agent, enabled: true }), InsufficientRoleError);
  });
});
