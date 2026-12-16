import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryIntegrationSettings } from '../../../../test/in-memory/in-memory-integration-settings.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidMcpActionLimitError, InvalidMcpReplyLimitError } from '../../domain/mcp-clients.errors.js';
import { ConfigureMcpActionLimit, GetMcpActionLimit, MCP_ACTION_LIMIT_CONFIGURED, McpActionLimitSetting } from '../mcp-action-limit.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };

/** ADR-0156 §10: the maximum of modifications per agent per hour, 60 by default, 1 to 500, set only by a TENANT_ADMIN. */
describe('the MCP action limit', () => {
  let clock: FakeClock;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let get: GetMcpActionLimit;
  let configure: ConfigureMcpActionLimit;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    get = new GetMcpActionLimit(settings);
    configure = new ConfigureMcpActionLimit(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('is 60 while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ perHour: 60, updatedAt: null });
    expect(await new McpActionLimitSetting(settings).perHour()).toBe(60);
  });

  it('is set by the organization administrator, kept with its instant and author and recorded with the number only', async () => {
    expect(expectOk(await configure.execute({ actor: admin, perHour: 5, correlationId: 'corr-1' }))).toEqual({ perHour: 5, updatedAt: clock.now() });

    expect(settings.actionLimit).toEqual({ value: 5, updatedAt: clock.now(), updatedBy: admin.type === 'AGENT' ? admin.agentId : '' });
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: MCP_ACTION_LIMIT_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { perHour: 5 }, correlationId: 'corr-1' });
    expect(MCP_ACTION_LIMIT_CONFIGURED).toBe('installation.mcp-action-limit-configured');
    expect(expectOk(await get.execute({ actor: productAdmin }))).toEqual({ perHour: 5, updatedAt: clock.now() });
    expect(await new McpActionLimitSetting(settings).perHour()).toBe(5);
  });

  it('keeps setting the default itself as a real change, so the choice of the organization is visible, and records nothing for the same value again', async () => {
    expectOk(await configure.execute({ actor: admin, perHour: 60 }));
    expect(settings.actionLimit?.value).toBe(60);
    expect(events.events).toHaveLength(1);
    clock.advance({ minutes: 5 });

    expect(expectOk(await configure.execute({ actor: admin, perHour: 60 })).updatedAt).not.toEqual(clock.now());
    expect(events.events).toHaveLength(1);
  });

  it.each([1, 500])('accepts the edge %i', async (perHour) => {
    expect(expectOk(await configure.execute({ actor: admin, perHour })).perHour).toBe(perHour);
  });

  it.each([0, 501, 1000, -3, 2.5, Number.NaN])('refuses %s, keeping and recording nothing', async (perHour) => {
    const refused = expectErr(await configure.execute({ actor: admin, perHour }), InvalidMcpActionLimitError);
    expect(refused.code).toBe('INVALID_MCP_ACTION_LIMIT');
    expect([settings.actionLimit, events.events]).toEqual([undefined, []]);
  });

  it('keeps the value range of the reply limit apart: 150 is a valid action limit, and the reply limit error is its own', async () => {
    expect(expectOk(await configure.execute({ actor: admin, perHour: 150 })).perHour).toBe(150);
    expect(expectErr(await configure.execute({ actor: admin, perHour: 501 }), InvalidMcpReplyLimitError)).toBeInstanceOf(InvalidMcpActionLimitError);
  });

  it('is read, never changed, by a product administrator (golden rule 9: decided here, before the value)', async () => {
    expectOk(await get.execute({ actor: productAdmin }));

    expectErr(await configure.execute({ actor: productAdmin, perHour: 1000 }), InsufficientRoleError);
    expect([settings.actionLimit, events.events]).toEqual([undefined, []]);
  });

  it('checks the role before the value: a PRODUCT_ADMIN with 9999 gets the role error, a TENANT_ADMIN with 501 the value error', async () => {
    expectErr(await configure.execute({ actor: productAdmin, perHour: 9999 }), InsufficientRoleError);
    expectErr(await configure.execute({ actor: admin, perHour: 501 }), InvalidMcpActionLimitError);
    expect([settings.actionLimit, events.events]).toEqual([undefined, []]);
  });

  it('is neither read nor changed by an agent without administration', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await configure.execute({ actor: agent, perHour: 5 }), InsufficientRoleError);
  });
});
