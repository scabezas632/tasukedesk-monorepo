import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryIntegrationSettings } from '../../../../test/in-memory/in-memory-integration-settings.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConfigurePersonalAccessTokensSetting, GetPersonalAccessTokensSetting, PERSONAL_ACCESS_TOKENS_CONFIGURED, PersonalAccessTokensSwitch } from '../personal-access-tokens-setting.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };
/** Never an administrator in practice (the assembler clears the mark); the marker is refused even if some caller built one that is. */
const tokenOfAdmin: ActorRef = { ...admin, credential: 'PERSONAL_ACCESS_TOKEN' };

/** ADR-0131 §4: «Tokens de acceso personal» of the organization, off while it was never set; only a TENANT_ADMIN reads and changes it, and never through a token. */
describe('the personal access tokens setting', () => {
  let clock: FakeClock;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let get: GetPersonalAccessTokensSetting;
  let configure: ConfigurePersonalAccessTokensSetting;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    get = new GetPersonalAccessTokensSetting(settings);
    configure = new ConfigurePersonalAccessTokensSetting(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('is off while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ enabled: false, updatedAt: null });
    expect(await new PersonalAccessTokensSwitch(settings).isOn()).toBe(false);
  });

  it('is turned on by the organization administrator, and the change is recorded with the new value only', async () => {
    const view = expectOk(await configure.execute({ actor: admin, enabled: true }));

    expect(view).toEqual({ enabled: true, updatedAt: clock.now() });
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ enabled: true, updatedAt: clock.now() });
    expect(await new PersonalAccessTokensSwitch(settings).isOn()).toBe(true);
    expect(settings.personalAccessTokensSetting?.updatedBy).toBe('00000000-0000-7000-8000-00000000ad01');
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: PERSONAL_ACCESS_TOKENS_CONFIGURED, aggregateType: 'IntegrationSettings', aggregateId: TEST_TENANT_ID, productId: null, payload: { enabled: true }, actor: { type: 'AGENT', id: admin.type === 'AGENT' ? admin.agentId : '' } });
    expect(PERSONAL_ACCESS_TOKENS_CONFIGURED).toBe('installation.personal-access-tokens-configured');
  });

  it('is turned off again, and a token that was usable follows the value in force at each read (never cached)', async () => {
    const switchOf = new PersonalAccessTokensSwitch(settings);
    expectOk(await configure.execute({ actor: admin, enabled: true }));
    expect(await switchOf.isOn()).toBe(true);
    expectOk(await configure.execute({ actor: admin, enabled: false }));
    expect(await switchOf.isOn()).toBe(false);
    expect(events.events.map((event) => event.payload)).toEqual([{ enabled: true }, { enabled: false }]);
  });

  it('records nothing when the value does not change (off without a document is already off)', async () => {
    expectOk(await configure.execute({ actor: admin, enabled: false }));
    expect(events.events).toHaveLength(0);
    expect(settings.personalAccessTokensSetting).toBeUndefined();

    expectOk(await configure.execute({ actor: admin, enabled: true }));
    expectOk(await configure.execute({ actor: admin, enabled: true }));
    expect(events.events).toHaveLength(1);
  });

  it.each([
    ['a product administrator', productAdmin],
    ['an agent without administration', agent],
    ['a token of an administrator', tokenOfAdmin],
  ])('is neither read nor changed by %s', async (_, actor) => {
    expectErr(await get.execute({ actor }), InsufficientRoleError);
    expectErr(await configure.execute({ actor, enabled: true }), InsufficientRoleError);
    expect(settings.personalAccessTokensSetting).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it('does not touch the other settings of the organization', async () => {
    expectOk(await configure.execute({ actor: admin, enabled: true }));
    expect(settings.setting).toBeUndefined();
    expect(settings.delegation).toBeUndefined();
    expect(settings.clients).toBeUndefined();
  });
});
