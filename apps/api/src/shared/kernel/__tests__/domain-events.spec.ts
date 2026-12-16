import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import type { ActorRef } from '../actor-ref.js';
import { actorSummary } from '../actor-ref.js';
import { AggregateRoot } from '../aggregate-root.js';
import { DefaultDomainContextFactory } from '../domain-context.js';
import type { DomainContext } from '../domain-context.js';
import { eventOf } from '../event-factory.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'agent-1', tenantAdmin: false, memberships: [], teamIds: [] };

describe('actorSummary', () => {
  it.each<[string, ActorRef, { type: string; id: string }]>([
    ['an agent', agent, { type: 'AGENT', id: 'agent-1' }],
    ['a contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c-1', productId: 'p-1', companyScope: false }, { type: 'CONTACT', id: 'c-1' }],
    ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p-1', apiKeyId: 'key-1', scopes: [] }, { type: 'SERVICE', id: 'key-1' }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }, { type: 'SYSTEM', id: 'scheduler' }],
    ['an automation, by its rule (ADR-0085 §5)', { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: 'p-1', ruleId: 'rule-1' }, { type: 'AUTOMATION', id: 'rule-1' }],
  ])('reduces %s to a type and an id and nothing else', (_, actor, expected) => {
    expect(actorSummary(actor)).toEqual(expected);
  });
});

describe('actorSummary and the MCP client (ADR-0156 §11)', () => {
  it('keeps the OAuth MCP client of an agent next to the agent id', () => {
    expect(actorSummary({ ...agent, viaMcpClient: 'claude' } as ActorRef)).toEqual({ type: 'AGENT', id: 'agent-1', viaMcpClient: 'claude' });
  });

  it('adds no key for a panel agent, a personal-access-token agent or any other kind of actor', () => {
    const actors: ActorRef[] = [
      agent,
      { ...agent, credential: 'PERSONAL_ACCESS_TOKEN' },
      { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c-1', productId: 'p-1', companyScope: false },
      { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p-1', apiKeyId: 'key-1', scopes: [] },
      { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: 'p-1', ruleId: 'rule-1' },
      { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' },
    ];
    for (const actor of actors) expect(actorSummary(actor)).not.toHaveProperty('viaMcpClient');
  });

  it('adds no key for an agent that did not come through an MCP client', () => {
    expect(Object.keys(actorSummary(agent))).toEqual(['type', 'id']);
  });
});

describe('DefaultDomainContextFactory', () => {
  const make = () => {
    const clock = new FakeClock();
    return { clock, factory: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
  };

  it('reads the clock once and exposes it as now', () => {
    const { clock, factory } = make();
    const ctx = factory.create({ actor: agent });
    clock.advance({ seconds: 5 });
    expect(ctx.now).toEqual(new Date('2026-01-01T00:00:00.000Z'));
  });

  it('generates ids from the id generator and keeps the supplied correlation and causation ids', () => {
    const { factory } = make();
    const ctx = factory.create({ actor: agent, correlationId: 'corr-1', causationId: 'cause-1' });
    expect(ctx).toMatchObject({ actor: agent, correlationId: 'corr-1', causationId: 'cause-1' });
    expect(ctx.nextId()).toBe('00000000-0000-7000-8000-000000000001');
    expect(ctx.nextId()).toBe('00000000-0000-7000-8000-000000000002');
  });

  it("takes the tenant from the actor: a change always happens in the actor's tenant (ADR-0030)", () => {
    const { factory } = make();
    expect(factory.create({ actor: agent }).tenantId).toBe(TEST_TENANT_ID);
    expect(factory.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'scheduler' } }).tenantId).toBe(OTHER_TENANT_ID);
  });

  it('defaults correlation and causation to fresh ids', () => {
    const { factory } = make();
    const ctx = factory.create({ actor: agent });
    expect(ctx.correlationId).toBe('00000000-0000-7000-8000-000000000001');
    expect(ctx.causationId).toBe('00000000-0000-7000-8000-000000000002');
  });
});

class SampleThing extends AggregateRoot<string> {
  constructor(id: string, version: number) {
    super(id, version);
  }
  touch(ctx: DomainContext): void {
    this.record(eventOf('sample.touched', { type: 'SampleThing', id: this.id, productId: null }, { n: 1 }, ctx));
  }
}

describe('eventOf and the MCP client (ADR-0156 §11)', () => {
  const factory = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const aggregate = { type: 'SampleThing', id: 'a-1', productId: 'p-1' };

  it('copies the MCP client of the actor next to the actor summary', () => {
    const ctx = factory.create({ actor: { ...agent, viaMcpClient: 'chatgpt' } as ActorRef });
    expect(eventOf('sample.touched', aggregate, {}, ctx).actor).toEqual({ type: 'AGENT', id: 'agent-1', viaMcpClient: 'chatgpt' });
  });

  it('stamps no MCP client when the actor has none', () => {
    const ctx = factory.create({ actor: agent });
    expect(eventOf('sample.touched', aggregate, {}, ctx).actor).toStrictEqual({ type: 'AGENT', id: 'agent-1' });
  });
});

describe('eventOf', () => {
  it('stamps id, time, tenant, actor and correlation from the context', () => {
    const factory = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = factory.create({ actor: agent, correlationId: 'corr-1', causationId: 'cause-1' });
    const event = eventOf('sample.touched', { type: 'SampleThing', id: 'a-1', productId: 'p-1' }, { n: 1 }, ctx);
    expect(event).toEqual({
      id: '00000000-0000-7000-8000-000000000001',
      type: 'sample.touched',
      occurredAt: new Date('2026-01-01T00:00:00.000Z'),
      tenantId: TEST_TENANT_ID,
      aggregateType: 'SampleThing',
      aggregateId: 'a-1',
      productId: 'p-1',
      schemaVersion: 1,
      actor: { type: 'AGENT', id: 'agent-1' },
      correlationId: 'corr-1',
      causationId: 'cause-1',
      payload: { n: 1 },
    });
  });
});

describe('AggregateRoot', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: agent });

  it('records events in order and hands them over once', () => {
    const thing = new SampleThing('a-1', 3);
    thing.touch(ctx);
    thing.touch(ctx);
    const events = thing.pullEvents();
    expect(events.map((e) => e.id)).toEqual(['00000000-0000-7000-8000-000000000003', '00000000-0000-7000-8000-000000000004']);
    expect(thing.pullEvents()).toEqual([]);
  });

  it('lets a repository read the events without taking them and acknowledge only the persisted ones', () => {
    const thing = new SampleThing('a-1', 0);
    thing.touch(ctx);
    const persisted = thing.peekEvents().slice();
    expect(thing.peekEvents()).toHaveLength(1); // peeking takes nothing
    thing.touch(ctx); // recorded while the save was running
    thing.acknowledgeEvents(persisted);
    expect(thing.peekEvents().map((e) => e.id)).not.toContain(persisted[0]?.id);
    expect(thing.peekEvents()).toHaveLength(1);
  });

  it('exposes the version it was loaded with', () => {
    expect(new SampleThing('a-1', 3).version).toBe(3);
  });
});
