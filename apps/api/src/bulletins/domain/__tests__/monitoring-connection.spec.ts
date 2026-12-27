import { bulletinsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { MonitoringConnection } from '../monitoring-connection.js';
import type { NewMonitoringConnection } from '../monitoring-connection.js';
import { InvalidMonitoringConnectionDataError, MonitoringConnectionRevokedError } from '../monitoring.errors.js';

const ADMIN = '019a0000-0000-7000-8000-0000000000f1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] };
/** What is stored of a key: the part that finds it, and the hash of its secret. */
const key = (digit: string) => ({ prefix: digit.repeat(16), secretHash: digit.repeat(64) });

function world() {
  const clock = new FakeClock();
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor });
  const create = (over: Partial<NewMonitoringConnection> = {}) => MonitoringConnection.create({ tool: 'NEW_RELIC', name: 'New Relic', key: key('1'), createdBy: ADMIN, ...over }, ctx());
  /** The connection as it reads after being stored: nothing recorded. */
  const stored = (over: Partial<NewMonitoringConnection> = {}) => MonitoringConnection.fromSnapshot(create(over).unwrap().toSnapshot());
  /** Which of the three keys of these tests it takes now. */
  const takes = (connection: MonitoringConnection) => ['1', '2', '3'].filter((digit) => connection.secretHashOf(key(digit).prefix, clock.now()).isSome());
  return { clock, ctx, create, stored, takes };
}

const events = (connection: MonitoringConnection) => connection.pullEvents().map((event) => [event.type, event.payload]);

describe('a connection with a monitoring tool (ADR-0173 §6)', () => {
  it('starts with its tool, its name trimmed, its key and who created it', () => {
    const { clock, create } = world();
    expect(create({ name: '  New Relic  ' }).unwrap().toSnapshot()).toEqual({
      id: expect.any(String), version: 0, tool: 'NEW_RELIC', name: 'New Relic', serviceLabel: null, key: { ...key('1'), createdAt: clock.now() }, previousKey: null, createdBy: ADMIN, createdAt: clock.now(), revokedAt: null,
    });
  });

  it('reads the service from the label «service» in Grafana and Alertmanager, unless another is given', () => {
    const { create } = world();
    const labelOf = (over: Partial<NewMonitoringConnection>) => create(over).unwrap().toSnapshot().serviceLabel;
    expect([labelOf({ tool: 'GRAFANA' }), labelOf({ tool: 'ALERTMANAGER', serviceLabel: ' app ' }), labelOf({ tool: 'DATADOG' }), labelOf({ tool: 'OTHER' })]).toEqual(['service', 'app', null, null]);
  });

  it.each([
    ['name', { name: '  ' }],
    ['name', { name: 'x'.repeat(101) }],
    ['serviceLabel', { tool: 'GRAFANA', serviceLabel: ' ' }],
    ['serviceLabel', { tool: 'GRAFANA', serviceLabel: 'x'.repeat(101) }],
    ['serviceLabel', { tool: 'NEW_RELIC', serviceLabel: 'service' }], // its messages have no labels
  ] as const)('refuses the %s of %j, and names the field only', (field, over) => {
    const refused = world().create(over).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidMonitoringConnectionDataError);
    expect([refused.field, refused.message]).toEqual([field, `Invalid monitoring connection data: ${field}`]);
  });

  it('counts the characters of a name, not its bytes', () => {
    expect(world().create({ name: '\u{1F600}'.repeat(100) }).isOk()).toBe(true);
    expect(world().create({ name: '\u{1F600}'.repeat(101) }).isErr()).toBe(true);
  });

  it('refuses to exist without a well-formed key: a fault of the caller', () => {
    expect(() => world().create({ key: { prefix: 'abc', secretHash: 'x' } })).toThrow('The key of a monitoring connection is malformed');
  });

  it('changes its name and its label, and says nothing when nothing changes', () => {
    const { ctx, stored } = world();
    const connection = stored({ tool: 'GRAFANA' });
    expect(connection.change({ name: 'Grafana', serviceLabel: 'app' }, ctx()).isOk()).toBe(true);
    expect(connection.toSnapshot()).toMatchObject({ name: 'Grafana', serviceLabel: 'app' });
    expect(connection.change({ name: ' Grafana ', serviceLabel: 'app' }, ctx()).isOk()).toBe(true);
    expect(events(connection)).toEqual([['bulletins.monitoring-connection-changed', { connectionId: connection.id }]]);
  });

  it('keeps the label it has when a change does not name one', () => {
    const { ctx, stored } = world();
    const connection = stored({ tool: 'GRAFANA', serviceLabel: 'app' });
    connection.change({ name: 'Grafana' }, ctx());
    expect(connection.toSnapshot().serviceLabel).toBe('app');
  });

  describe('its key', () => {
    it('is the only one it takes', () => {
      const { stored, takes } = world();
      expect(takes(stored())).toEqual(['1']);
    });

    it('leaves the previous one working for a day after it changes, and not a moment more', () => {
      const { clock, ctx, stored, takes } = world();
      const connection = stored();
      const until = connection.rotateKey(key('2'), ctx()).unwrap();
      expect(until).toEqual(new Date(clock.now().getTime() + 24 * 3_600_000));
      expect(takes(connection)).toEqual(['1', '2']);
      clock.advance({ minutes: 24 * 60, milliseconds: -1 });
      expect(takes(connection)).toEqual(['1', '2']);
      clock.advance({ milliseconds: 1 });
      expect(takes(connection)).toEqual(['2']);
    });

    it('is one of two at most: changing it again ends the older one', () => {
      const { ctx, stored, takes } = world();
      const connection = stored();
      connection.rotateKey(key('2'), ctx());
      connection.rotateKey(key('3'), ctx());
      expect(takes(connection)).toEqual(['2', '3']);
    });

    it('lets the previous one be ended at once, a second time without effect', () => {
      const { ctx, stored, takes } = world();
      const connection = stored();
      connection.rotateKey(key('2'), ctx());
      connection.pullEvents();
      expect([connection.endPreviousKey(ctx()).isOk(), connection.endPreviousKey(ctx()).isOk()]).toEqual([true, true]);
      expect([takes(connection), events(connection)]).toEqual([['2'], [['bulletins.monitoring-connection-previous-key-ended', { connectionId: connection.id }]]]);
    });

    it('says nothing when the previous one had already run out by itself', () => {
      const { clock, ctx, stored } = world();
      const connection = stored();
      connection.rotateKey(key('2'), ctx());
      connection.pullEvents();
      clock.advance({ minutes: 24 * 60 });
      connection.endPreviousKey(ctx());
      expect(events(connection)).toEqual([]);
    });
  });

  describe('revoked', () => {
    it('takes no key, neither the current nor the previous one, and stays so', () => {
      const { clock, ctx, stored, takes } = world();
      const connection = stored();
      connection.rotateKey(key('2'), ctx());
      connection.pullEvents();
      const revokedAt = clock.now();
      connection.revoke(ctx());
      clock.advance({ minutes: 5 });
      connection.revoke(ctx());
      expect([takes(connection), connection.toSnapshot().revokedAt, connection.toSnapshot().previousKey]).toEqual([[], revokedAt, null]);
      expect(events(connection)).toEqual([['bulletins.monitoring-connection-revoked', { connectionId: connection.id }]]);
    });

    it('changes no more', () => {
      const { ctx, stored } = world();
      const connection = stored();
      connection.revoke(ctx());
      connection.pullEvents();
      for (const refused of [connection.change({ name: 'Other' }, ctx()), connection.rotateKey(key('2'), ctx()), connection.endPreviousKey(ctx())]) {
        expect(refused.unwrapErr()).toBeInstanceOf(MonitoringConnectionRevokedError);
      }
      expect(events(connection)).toEqual([]);
    });
  });

  it('records ids and the public part of a key only: never its name, its label or a hash', () => {
    const { ctx, create } = world();
    const connection = create({ tool: 'GRAFANA', name: 'Grafana of Ada', serviceLabel: 'app' }).unwrap();
    connection.change({ name: 'Grafana of Grace' }, ctx());
    connection.rotateKey(key('2'), ctx());
    connection.endPreviousKey(ctx());
    connection.revoke(ctx());
    const recorded = connection.pullEvents();
    expect(recorded.map((event) => [event.type, event.payload])).toEqual([
      ['bulletins.monitoring-connection-created', { connectionId: connection.id, prefix: key('1').prefix }],
      ['bulletins.monitoring-connection-changed', { connectionId: connection.id }],
      ['bulletins.monitoring-connection-key-rotated', { connectionId: connection.id, prefix: key('2').prefix }],
      ['bulletins.monitoring-connection-previous-key-ended', { connectionId: connection.id }],
      ['bulletins.monitoring-connection-revoked', { connectionId: connection.id }],
    ]);
    for (const event of recorded) {
      expect(bulletinsEventSchemas[event.type as keyof typeof bulletinsEventSchemas].safeParse(event.payload).success).toBe(true);
      expect([event.aggregateType, event.productId]).toEqual(['MonitoringConnection', null]);
    }
  });
});
