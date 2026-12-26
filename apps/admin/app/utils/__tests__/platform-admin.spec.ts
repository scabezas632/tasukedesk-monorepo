import { describe, expect, it } from 'vitest';
import type { Agent, ApiKey } from '@tasuke/sdk';
import { agentRows, cleanAgentName, cleanKeyLabel, cleanSubject, applicationOfRole, grantableProducts, keyRows, scopeChoices } from '../platform-admin';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
];
const agent = (overrides: Partial<Agent> = {}): Agent => ({ id: 'a1', displayName: 'Ada', active: true, platformAdmin: false, identities: [], memberships: [], invitation: null, ...overrides });

describe('the names typed in the forms', () => {
  it.each([
    ['an agent name', cleanAgentName, 255],
    ['an identity subject', cleanSubject, 255],
    ['the label of a key', cleanKeyLabel, 100],
  ] as const)('%s is trimmed and has 1 to %s characters', (_label, clean, max) => {
    expect(clean('  x ')).toEqual({ ok: true, value: 'x' });
    expect(clean('y'.repeat(max))).toMatchObject({ ok: true });
    expect(clean('   ')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(clean('y'.repeat(max + 1))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });
});

describe('the rows of the agents', () => {
  it('say each role by the name of its product in the line of its application, products in alphabetical order, and each identity by its provider', () => {
    const [row] = agentRows(
      [agent({ memberships: [{ productId: 'p1', role: 'AGENT' }, { productId: 'p2', role: 'PRODUCT_ADMIN' }], identities: [{ provider: 'dev-idp' }] })],
      products,
      'me',
    );
    expect(row?.accesses).toEqual([
      { key: 'desk', roles: [{ productId: 'p1', productName: 'iBuilder', role: 'AGENT' }] },
      { key: 'all', roles: [{ productId: 'p2', productName: 'Alfa', role: 'PRODUCT_ADMIN' }] },
    ]);
    expect(row?.providers).toEqual(['dev-idp']);
  });

  it('carry each agent’s image through the BFF, at the size of a list, when they have one (ADR-0102 §2)', () => {
    const id = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
    const [pictured, plain] = agentRows([agent({ id, avatar: { version: 4, url64: '', url256: '' } }), agent({ avatar: null })], products, 'me');
    expect(pictured?.avatar).toBe(`/api/agents/${id}/avatar?size=64&v=4`);
    expect(plain?.avatar).toBeUndefined();
  });

  it('never name a product the list does not know: a dash, not the id', () => {
    const [row] = agentRows([agent({ memberships: [{ productId: 'gone', role: 'AGENT' }] })], products, 'me');
    expect(row?.accesses).toEqual([{ key: 'desk', roles: [{ productId: 'gone', productName: '—', role: 'AGENT' }] }]);
  });

  it('mark the agent who is looking: no self administration, whatever the row says', () => {
    const rows = agentRows([agent({ id: 'me' }), agent({ id: 'other' })], products, 'me');
    expect(rows.map((r) => [r.id, r.isMe, r.canAdminister])).toEqual([
      ['me', true, false],
      ['other', false, true],
    ]);
  });

  it('offer nothing to change on an agent who was deactivated but to reactivate them', () => {
    const [row] = agentRows([agent({ active: false })], products, 'me');
    expect(row?.canAdminister).toBe(false);
    expect(row?.canReactivate).toBe(true);
  });

  it('offer to reactivate only a deactivated agent who is not the one looking', () => {
    const rows = agentRows([agent({ id: 'me', active: false }), agent({ id: 'other' })], products, 'me');
    expect(rows.map((r) => [r.id, r.canReactivate])).toEqual([['me', false], ['other', false]]);
  });

  it('say who is a platform admin', () => {
    expect(agentRows([agent({ platformAdmin: true })], products, 'me')[0]?.platformAdmin).toBe(true);
  });
});

describe('the products an agent can be given a role in', () => {
  it('are the active ones where the agent has no role yet, by name', () => {
    const row = agentRows([agent({ memberships: [{ productId: 'p1', role: 'AGENT' }] })], products, 'me')[0]!;
    expect(grantableProducts(row, products, 'desk').map((p) => p.id)).toEqual(['p2']);
    expect(grantableProducts(row, products, 'dojo').map((p) => p.id)).toEqual(['p2', 'p1']);
  });
});

describe('the rows of the API keys', () => {
  const key = (overrides: Partial<ApiKey> = {}): ApiKey => ({ id: 'k1', label: 'Backoffice', prefix: 'abc', productId: 'p1', createdBy: 'a1', createdAt: '2026-10-01T10:00:00.000Z', lastUsedAt: null, revokedAt: null, scopes: ['tickets:create'], ...overrides });

  it('say the product by name, whether the key works, and whether it was ever used', () => {
    const rows = keyRows([key(), key({ id: 'k2', revokedAt: '2026-10-02T10:00:00.000Z', lastUsedAt: '2026-10-01T12:00:00.000Z' })], products);
    expect(rows.map((r) => [r.id, r.productName, r.state, r.used])).toEqual([
      ['k1', 'iBuilder', 'active', false],
      ['k2', 'iBuilder', 'revoked', true],
    ]);
  });

  it('keep the order the API gave them', () => {
    expect(keyRows([key({ id: 'b' }), key({ id: 'a' })], products).map((r) => r.id)).toEqual(['b', 'a']);
  });
});

describe('the scopes of a key', () => {
  it('are the three the API has, in the order of the API', () => {
    expect(scopeChoices).toEqual(['tickets:create', 'tickets:read', 'analytics:read']);
  });
});

// ADR-0170 §9: one role per application and product; «Personas» shows those of the application chosen.
describe('the accesses of a person', () => {
  const both = agent({ memberships: [{ productId: 'p1', role: 'AGENT' }, { productId: 'p2', role: 'PRODUCT_ADMIN' }], knowledgeMemberships: [{ productId: 'p1', role: 'EDITOR' }, { productId: 'p2', role: 'AUTHOR' }] });

  it('have one line per application used, in the order of the panel, then «all» for who administers a product, and hide no role', () => {
    const [row] = agentRows([both], products, 'me');
    expect(row!.accesses.map((line) => [line.key, line.roles.map((role) => [role.productId, role.role])])).toEqual([
      ['desk', [['p1', 'AGENT']]],
      ['dojo', [['p2', 'AUTHOR'], ['p1', 'EDITOR']]],
      ['all', [['p2', 'PRODUCT_ADMIN']]],
    ]);
  });

  it('offer no product to who administers it, in either application', () => {
    const [row] = agentRows([agent({ memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] })], products, 'me');
    expect(grantableProducts(row!, products, 'desk').map((product) => product.id)).toEqual(['p2']);
    expect(grantableProducts(row!, products, 'dojo').map((product) => product.id)).toEqual(['p2']);
  });

  // ADR-0173 §9: «Publicador» belongs to the organization, not to a product.
  it('list the Publicador as one access of Shirase, without a product, before «all»', () => {
    const [row] = agentRows([{ ...both, bulletinPublisher: true }], products, 'me');
    expect(row!.accesses.map((line) => line.key)).toEqual(['desk', 'dojo', 'shirase', 'all']);
    expect(row!.accesses[2]!.roles).toEqual([{ productId: '', productName: '', role: 'PUBLISHER' }]);
    expect(grantableProducts(row!, products, 'shirase')).toEqual([]);
    expect(applicationOfRole('PUBLISHER')).toBe('shirase');
  });

  it('say that an active administrator of the organization publishes by administering it, unless they hold the role itself', () => {
    const lineOf = (over: Partial<Agent>) => agentRows([{ ...both, memberships: [], knowledgeMemberships: [], ...over }], products, 'me')[0]!.accesses;
    expect(lineOf({ platformAdmin: true })).toEqual([{ key: 'shirase', roles: [], administers: true }]);
    expect(lineOf({ platformAdmin: true, bulletinPublisher: true })).toEqual([{ key: 'shirase', roles: [{ productId: '', productName: '', role: 'PUBLISHER' }] }]);
    expect(lineOf({ platformAdmin: true, active: false })).toEqual([]);
    expect(lineOf({ platformAdmin: false })).toEqual([]);
  });

  it('read an API of before Dojo as nobody having a role there', () => {
    const before = { ...both };
    delete before.knowledgeMemberships;
    expect(agentRows([{ ...before, memberships: [] }], products, 'me')[0]!.accesses).toEqual([]);
  });
});
