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
import { InvalidMcpReplyLimitError } from '../../domain/mcp-clients.errors.js';
import { ConfigureMcpReplyLimit, GetMcpReplyLimit, MCP_REPLY_LIMIT_CONFIGURED, McpReplyLimitSetting } from '../mcp-reply-limit.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };

/** ADR-0153 §7: the maximum of replies per agent per hour, 20 by default, 1 to 100, set only by a TENANT_ADMIN. */
describe('the MCP reply limit', () => {
  let clock: FakeClock;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let get: GetMcpReplyLimit;
  let configure: ConfigureMcpReplyLimit;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    get = new GetMcpReplyLimit(settings);
    configure = new ConfigureMcpReplyLimit(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('is 20 while the organization never set it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ perHour: 20, updatedAt: null });
    expect(await new McpReplyLimitSetting(settings).perHour()).toBe(20);
  });

  it('is set by the organization administrator, kept with its instant and author and recorded with the number only', async () => {
    expect(expectOk(await configure.execute({ actor: admin, perHour: 5, correlationId: 'corr-1' }))).toEqual({ perHour: 5, updatedAt: clock.now() });

    expect(settings.replyLimit).toEqual({ value: 5, updatedAt: clock.now(), updatedBy: admin.type === 'AGENT' ? admin.agentId : '' });
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: MCP_REPLY_LIMIT_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { perHour: 5 }, correlationId: 'corr-1' });
    expect(expectOk(await get.execute({ actor: productAdmin }))).toEqual({ perHour: 5, updatedAt: clock.now() });
    expect(await new McpReplyLimitSetting(settings).perHour()).toBe(5);
  });

  it('records nothing when the value does not change', async () => {
    expectOk(await configure.execute({ actor: admin, perHour: 30 }));
    clock.advance({ minutes: 5 });

    expect(expectOk(await configure.execute({ actor: admin, perHour: 30 })).updatedAt).not.toEqual(clock.now());
    expect(events.events).toHaveLength(1);
  });

  it.each([1, 100])('accepts the edge %i', async (perHour) => {
    expect(expectOk(await configure.execute({ actor: admin, perHour })).perHour).toBe(perHour);
  });

  it.each([0, 101, -3, 2.5, Number.NaN])('refuses %s, keeping and recording nothing', async (perHour) => {
    expectErr(await configure.execute({ actor: admin, perHour }), InvalidMcpReplyLimitError);
    expect([settings.replyLimit, events.events]).toEqual([undefined, []]);
  });

  it('is read, never changed, by a product administrator (golden rule 9: decided here, before the value)', async () => {
    expectOk(await get.execute({ actor: productAdmin }));

    expectErr(await configure.execute({ actor: productAdmin, perHour: 200 }), InsufficientRoleError);
    expect([settings.replyLimit, events.events]).toEqual([undefined, []]);
  });

  it('is neither read nor changed by an agent without administration', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await configure.execute({ actor: agent, perHour: 5 }), InsufficientRoleError);
  });
});
