import { describe, expect, it } from 'vitest';
import { bulletinsEventSchemas } from '../index.js';

const ID = '019a0000-0000-7000-8000-0000000000a1';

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
