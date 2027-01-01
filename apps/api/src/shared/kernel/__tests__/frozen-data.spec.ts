import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../actor-ref.js';
import { frozenMarkOf, isFrozenData, isWithheldFrom } from '../frozen-data.js';

const AT = new Date('2027-01-09T12:00:00.000Z');
const agent = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const officer: ActorRef = { ...agent, tenantAdmin: false, privacyOfficer: true };

/** ADR-0191 §5: who reads data that are frozen. */
describe('frozen data', () => {
  it('are withheld from everybody but the privacy officer, who administers the organization or not', () => {
    expect([isWithheldFrom(agent, { frozenAt: AT }), isWithheldFrom(officer, { frozenAt: AT })]).toEqual([true, false]);
    expect(isWithheldFrom({ type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }, { frozenAt: AT })).toBe(true);
  });

  it('are not frozen without a date, nor once they were erased: nothing is left to withhold', () => {
    for (const data of [{}, { frozenAt: null }, { frozenAt: AT, erasedAt: AT }]) {
      expect(isFrozenData(data)).toBe(false);
      expect(isWithheldFrom(agent, data)).toBe(false);
      expect(frozenMarkOf(agent, data)).toEqual({});
    }
  });

  it('say since when to whoever reads them, and that they are withheld only where they are', () => {
    expect(frozenMarkOf(agent, { frozenAt: AT })).toEqual({ frozenAt: AT, contentWithheld: true });
    expect(frozenMarkOf(officer, { frozenAt: AT, erasedAt: null })).toEqual({ frozenAt: AT });
  });
});
