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
import { ConfigureMcpActionsDelegation, GetMcpActionsDelegation, MCP_ACTIONS_DELEGATION_CONFIGURED, McpActionsDelegationSwitch } from '../mcp-actions-delegation.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000k1', scopes: ['tickets:read'] };

/** ADR-0153 §5: one flag of the organization lets a PRODUCT_ADMIN turn the MCP actions of their own products on and off; only a TENANT_ADMIN sets it. */
describe('the MCP actions delegation', () => {
  let clock: FakeClock;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let get: GetMcpActionsDelegation;
  let configure: ConfigureMcpActionsDelegation;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    get = new GetMcpActionsDelegation(settings);
    configure = new ConfigureMcpActionsDelegation(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('is off while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ productAdminsMayConfigure: false, updatedAt: null });
    expect(await new McpActionsDelegationSwitch(settings).productAdminsMayConfigure()).toBe(false);
  });

  it('is turned on by the organization administrator, kept with its instant and author and recorded with the flag only', async () => {
    expect(expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: true, correlationId: 'corr-1' }))).toEqual({ productAdminsMayConfigure: true, updatedAt: clock.now() });

    expect(settings.actionsDelegation).toEqual({ value: true, updatedAt: clock.now(), updatedBy: admin.type === 'AGENT' ? admin.agentId : '' });
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: MCP_ACTIONS_DELEGATION_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { productAdminsMayConfigure: true }, correlationId: 'corr-1' });
    expect(await new McpActionsDelegationSwitch(settings).productAdminsMayConfigure()).toBe(true);
  });

  it('is independent of the delegation of the MCP content: turning one on leaves the other as it was', async () => {
    expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: true }));

    expect(settings.delegation).toBeUndefined();
    expect(await new McpActionsDelegationSwitch(settings).productAdminsMayConfigure()).toBe(true);
  });

  it('records nothing when the value does not change', async () => {
    expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: false }));
    expect([settings.actionsDelegation, events.events]).toEqual([undefined, []]);

    expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: true }));
    clock.advance({ minutes: 5 });
    expect(expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: true })).updatedAt).not.toEqual(clock.now());
    expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: false }));
    expect(events.events.map((event) => event.payload)).toEqual([{ productAdminsMayConfigure: true }, { productAdminsMayConfigure: false }]);
  });

  it('is read, never changed, by a product administrator (golden rule 9: decided here)', async () => {
    expect(expectOk(await get.execute({ actor: productAdmin }))).toEqual({ productAdminsMayConfigure: false, updatedAt: null });
    expectOk(await configure.execute({ actor: admin, productAdminsMayConfigure: true }));
    expect(expectOk(await get.execute({ actor: productAdmin }))).toEqual({ productAdminsMayConfigure: true, updatedAt: clock.now() });

    const before = [settings.actionsDelegation, events.events.length];
    expectErr(await configure.execute({ actor: productAdmin, productAdminsMayConfigure: true }), InsufficientRoleError);
    expect([settings.actionsDelegation, events.events.length]).toEqual(before);
  });

  it.each([
    ['an agent without administration', agent],
    ['a service', service],
  ])('is neither read nor changed by %s', async (_, actor) => {
    expectErr(await get.execute({ actor }), InsufficientRoleError);
    expectErr(await configure.execute({ actor, productAdminsMayConfigure: true }), InsufficientRoleError);
    expect(events.events).toHaveLength(0);
  });
});
