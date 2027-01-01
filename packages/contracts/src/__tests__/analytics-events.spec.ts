import { describe, expect, it } from 'vitest';
import { analyticsEventSchemas } from '../index.js';

const ofDashboard = { reportDashboardId: '00000000-0000-7000-8000-0000000000bb', minimumRole: 'SUPERVISOR' };
const factsOf = (type: string) =>
  type.startsWith('analytics.organization-') ? { ...ofDashboard, productIds: ['00000000-0000-7000-8000-0000000000aa'] } : { ...ofDashboard, productId: '00000000-0000-7000-8000-0000000000aa' };

describe('analyticsEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the events the analytics context records', () => {
    expect(Object.keys(analyticsEventSchemas).sort()).toEqual([
      'analytics.organization-report-dashboard-created',
      'analytics.organization-report-dashboard-deleted',
      'analytics.organization-report-dashboard-updated',
      'analytics.report-dashboard-created',
      'analytics.report-dashboard-deleted',
      'analytics.report-dashboard-updated',
    ]);
  });

  it.each(Object.entries(analyticsEventSchemas))('%s takes ids and the least role, and refuses a name (golden rule 7)', (type, schema) => {
    const facts = factsOf(type);
    expect(schema.safeParse(facts).success).toBe(true);
    expect(schema.safeParse({ ...facts, name: 'Soporte' }).success).toBe(false);
    expect(schema.safeParse({ ...facts, minimumRole: 'OWNER' }).success).toBe(false);
  });
});
