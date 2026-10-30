import { describe, expect, it } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import { companyTabQuery, companyTabs, selectedCompanyTab } from '../company-tabs';

const me = (overrides: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'a', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }], teamIds: [], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' }, ...overrides });
const ALL = new Set(['tickets', 'contacts', 'policies', 'tags', 'settings'] as const);

describe('the tabs of a company page', () => {
  it('gives a member of a product the tickets, the contacts, the policies and the tags (ADR-0091 §3), and no settings', () => {
    expect(companyTabs(me(), ALL)).toEqual(['tickets', 'contacts', 'policies', 'tags']);
  });

  it('gives the platform admin with a role every tab, the settings last', () => {
    expect(companyTabs(me({ platformAdmin: true }), ALL)).toEqual(['tickets', 'contacts', 'policies', 'tags', 'settings']);
  });

  it('gives the platform admin without a role only the settings: tickets, contacts and policies are seen through a product', () => {
    expect(companyTabs(me({ platformAdmin: true, memberships: [] }), ALL)).toEqual(['settings']);
  });

  it('names no tab that is not built yet', () => {
    expect(companyTabs(me({ platformAdmin: true }), new Set(['tickets', 'policies'] as const))).toEqual(['tickets', 'policies']);
    expect(companyTabs(me({ platformAdmin: true, memberships: [] }), new Set(['tickets', 'policies'] as const))).toEqual([]);
  });
});

describe('the tab in the address', () => {
  const available = ['tickets', 'contacts', 'policies'] as const;

  it('is the one the address names when the viewer has it', () => {
    expect(selectedCompanyTab('policies', available)).toBe('policies');
  });

  it('falls back to the first tab when the address names none, an unknown one or one the viewer lacks', () => {
    expect(selectedCompanyTab(undefined, available)).toBe('tickets');
    expect(selectedCompanyTab('nonsense', available)).toBe('tickets');
    expect(selectedCompanyTab('settings', available)).toBe('tickets');
    expect(selectedCompanyTab(['policies'], available)).toBe('tickets');
  });

  it('is no tab at all when the viewer has none', () => {
    expect(selectedCompanyTab('tickets', [])).toBeUndefined();
  });

  it('leaves the default tab out of the address and keeps the rest of the query', () => {
    expect(companyTabQuery({ x: '1', tab: 'policies' }, 'tickets', available)).toEqual({ x: '1' });
    expect(companyTabQuery({ x: '1' }, 'policies', available)).toEqual({ x: '1', tab: 'policies' });
  });
});
