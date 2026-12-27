import { describe, expect, it } from 'vitest';
import {
  bulletinsEventSchemas,
  changeMonitoringConnectionRequestSchema,
  createMonitoringConnectionRequestSchema,
  dropPreviousMonitoringKeyQuerySchema,
  listMonitoringConnectionsQuerySchema,
  listMonitoringSignalsQuerySchema,
  monitoringConnectionSchema,
  monitoringSignalSchema,
  rotateMonitoringKeyRequestSchema,
} from '../index.js';

const ID = '019a0000-0000-7000-8000-0000000000a1';
const AT = '2026-12-24T10:42:00.000Z';

describe('requests of the connections with the monitoring (ADR-0173 §6)', () => {
  it('trims a name and a label, and bounds each to 100 characters', () => {
    expect(createMonitoringConnectionRequestSchema.parse({ tool: 'GRAFANA', name: '  Grafana  ', serviceLabel: ' app ' })).toEqual({ tool: 'GRAFANA', name: 'Grafana', serviceLabel: 'app' });
    for (const wrong of [{ name: ' ' }, { name: 'x'.repeat(101) }, { name: 'a', serviceLabel: '' }, { name: 'a', serviceLabel: 'x'.repeat(101) }]) {
      expect(createMonitoringConnectionRequestSchema.safeParse({ tool: 'GRAFANA', ...wrong }).success).toBe(false);
      expect(changeMonitoringConnectionRequestSchema.safeParse(wrong).success).toBe(false);
    }
  });

  it('takes the tools it knows, and never a key of the caller nor a change of tool', () => {
    expect(createMonitoringConnectionRequestSchema.safeParse({ tool: 'ZABBIX', name: 'a' }).success).toBe(false);
    expect(createMonitoringConnectionRequestSchema.safeParse({ tool: 'OTHER', name: 'a', key: 'tsm_mine' }).success).toBe(false);
    expect(changeMonitoringConnectionRequestSchema.safeParse({ tool: 'OTHER', name: 'a' }).success).toBe(false);
  });

  it('changes a key, or ends the one before it, named by the part of it that is no secret', () => {
    for (const schema of [rotateMonitoringKeyRequestSchema, dropPreviousMonitoringKeyQuerySchema]) {
      expect(schema.safeParse({ keyPrefix: '0123456789abcdef' }).success).toBe(true);
      for (const wrong of [{}, { keyPrefix: '' }, { keyPrefix: 'x'.repeat(101) }, { keyPrefix: 'a', key: 'tsm_mine' }]) expect(schema.safeParse(wrong).success).toBe(false);
    }
  });

  it('counts the ignored signals from an instant with its offset, or from none', () => {
    expect(listMonitoringConnectionsQuerySchema.safeParse({ ignoredSince: '2026-12-24T00:00:00-03:00' }).success).toBe(true);
    expect(listMonitoringConnectionsQuerySchema.safeParse({}).success).toBe(true);
    expect(listMonitoringConnectionsQuerySchema.safeParse({ ignoredSince: '2026-12-24' }).success).toBe(false);
  });
});

describe('what is answered of a connection', () => {
  it('drops whatever the contract does not declare: a hash of a key never leaves', () => {
    const connection = {
      id: ID,
      tool: 'NEW_RELIC',
      name: 'New Relic',
      createdBy: { agentId: ID, displayName: 'Ada' },
      createdAt: AT,
      lastSignalAt: null,
      revokedAt: null,
      serviceLabel: null,
      keyPrefix: '0123456789abcdef',
      keyCreatedAt: AT,
      previousKeyValidUntil: null,
      signalsUrl: null,
      ignored: 2,
    };
    expect(monitoringConnectionSchema.parse({ ...connection, secretHash: 'ab'.repeat(32), key: 'tsm_x' })).toEqual(connection);
  });
});

describe('the signals of a connection (ADR-0173 §6)', () => {
  it('asks for all of them or for the ignored ones, a page at a time', () => {
    expect(listMonitoringSignalsQuerySchema.parse({ ignored: 'true', limit: '50', cursor: 'abc' })).toEqual({ ignored: true, limit: 50, cursor: 'abc' });
    expect(listMonitoringSignalsQuerySchema.parse({})).toEqual({});
    for (const wrong of [{ ignored: 'maybe' }, { limit: '0' }, { limit: '101' }, { service: 'invoices-api' }]) expect(listMonitoringSignalsQuerySchema.safeParse(wrong).success).toBe(false);
  });

  it('shows what one said and why it was ignored, and drops the identifier of its alert', () => {
    const signal = { id: ID, receivedAt: AT, kind: null, word: 'CREATED', services: ['invoices-api'], ignored: 'UNKNOWN_WORD' };
    expect(monitoringSignalSchema.parse({ ...signal, connectionId: ID, content: { alert: { hash: 'ab'.repeat(32), shown: 'issue-1' } } })).toEqual(signal);
  });
});

describe('events of the connections (ADR-0173 §9)', () => {
  const [created, changed, rotated, ended, revoked] = (['created', 'changed', 'key-rotated', 'previous-key-ended', 'revoked'] as const).map((what) => bulletinsEventSchemas[`bulletins.monitoring-connection-${what}`]);

  it('carries the connection and the part of a key that is no secret', () => {
    for (const schema of [created, rotated]) {
      expect(schema?.safeParse({ connectionId: ID, prefix: '0123456789abcdef' }).success).toBe(true);
      expect(schema?.safeParse({ connectionId: ID }).success).toBe(false);
      expect(schema?.safeParse({ connectionId: ID, prefix: `tsm_0123456789abcdef_${'a'.repeat(43)}` }).success).toBe(false);
    }
    for (const schema of [changed, ended, revoked]) expect(schema?.safeParse({ connectionId: ID }).success).toBe(true);
  });

  it('refuses a name, a label or a hash in any of them', () => {
    for (const schema of [created, changed, rotated, ended, revoked]) {
      for (const extra of [{ name: 'New Relic' }, { serviceLabel: 'service' }, { secretHash: 'ab'.repeat(32) }]) {
        expect(schema?.safeParse({ connectionId: ID, prefix: '0123456789abcdef', ...extra }).success).toBe(false);
      }
    }
  });
});
