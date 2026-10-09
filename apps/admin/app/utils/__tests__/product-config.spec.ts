import { describe, expect, it } from 'vitest';
import type { ProductAgent, Status, Team } from '@tasuke/sdk';
import { administersProduct } from '../navigation';
import { cleanName, identityDraft, levelValue, memberCandidates, memberViews, screenState, statusActions, statusGroups, teamRows } from '../product-config';

const status = (id: string, name: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name, category, archived: false, syncRole: null, ...extra });
const team = (id: string, name: string, level: number, memberIds: string[] = []): Team => ({ id, name, level, helpDesk: level === 1, memberIds, productId: 'p' });
const agents: ProductAgent[] = [
  { id: 'a1', displayName: 'Ada Agent', active: true },
  { id: 'a2', displayName: 'Bruno Baja', active: false },
  { id: 'a3', displayName: 'Carla Costa', active: true },
];

describe('who configures a product', () => {
  const me = (memberships: Array<{ productId: string; role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN' }>, platformAdmin = false) =>
    ({ kind: 'AGENT' as const, id: 'a', displayName: 'A', active: true, platformAdmin, memberships, teamIds: [] });

  it('is the PRODUCT_ADMIN of that product, and nobody else', () => {
    expect(administersProduct(me([{ productId: 'p', role: 'PRODUCT_ADMIN' }]), 'p')).toBe(true);
    expect(administersProduct(me([{ productId: 'p', role: 'SUPERVISOR' }]), 'p')).toBe(false);
    expect(administersProduct(me([{ productId: 'other', role: 'PRODUCT_ADMIN' }]), 'p')).toBe(false);
    expect(administersProduct(me([], true), 'p')).toBe(false); // the platform flag alone configures no product
    expect(administersProduct(me([{ productId: 'p', role: 'PRODUCT_ADMIN' }]), undefined)).toBe(false);
  });
});

describe('the statuses by category', () => {
  const all = [
    status('s5', 'Resuelto', 'SOLVED'),
    status('s1', 'Nuevo', 'NEW'),
    status('s3', 'Zeta', 'OPEN'),
    status('s2', 'En progreso', 'OPEN'),
    status('s6', 'Antiguo', 'OPEN', { archived: true }),
  ];

  it('lists the six fixed categories in order, empty ones included, so none can be missed', () => {
    expect(statusGroups(all).map((group) => group.category)).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
    expect(statusGroups(all).find((group) => group.category === 'CLOSED')?.statuses).toEqual([]);
  });

  it('puts the active statuses first by name and the archived ones last', () => {
    expect(statusGroups(all).find((group) => group.category === 'OPEN')?.statuses.map((s) => s.name)).toEqual(['En progreso', 'Zeta', 'Antiguo']);
  });
});

describe('what can be done to a status (the UI hides what the API forbids; the API still decides)', () => {
  it('offers rename and archive on an active, ordinary status', () => {
    expect(statusActions(status('s2', 'En progreso', 'OPEN'), 's1')).toEqual({ rename: true, archive: true, makeDefault: false });
  });

  it('offers to make an active NEW status the default, unless it already is', () => {
    expect(statusActions(status('s7', 'Otro nuevo', 'NEW'), 's1').makeDefault).toBe(true);
    expect(statusActions(status('s1', 'Nuevo', 'NEW'), 's1').makeDefault).toBe(false);
  });

  it('does not offer to archive the default status, nor one with a sync role', () => {
    expect(statusActions(status('s1', 'Nuevo', 'NEW'), 's1').archive).toBe(false);
    expect(statusActions(status('s8', 'Reabierto', 'OPEN', { syncRole: 'REOPEN' }), 's1').archive).toBe(false);
    expect(statusActions(status('s8', 'Reabierto', 'OPEN', { syncRole: 'REOPEN' }), 's1').rename).toBe(true);
  });

  it('offers nothing on an archived status', () => {
    expect(statusActions(status('s6', 'Antiguo', 'NEW', { archived: true }), 's1')).toEqual({ rename: false, archive: false, makeDefault: false });
  });
});

describe('the teams', () => {
  it('are listed by level and then by name, the help desk first', () => {
    expect(teamRows([team('t3', 'Zeta', 2), team('t1', 'Mesa de ayuda', 1), team('t2', 'Alfa', 2)]).map((t) => t.name)).toEqual(['Mesa de ayuda', 'Alfa', 'Zeta']);
  });

  it('show their members by name, with the ones the directory cannot name as such and the inactive marked', () => {
    expect(memberViews(team('t', 'x', 2, ['a1', 'a2', 'ghost']), agents)).toEqual([
      { id: 'a1', name: 'Ada Agent', active: true },
      { id: 'a2', name: 'Bruno Baja', active: false },
      { id: 'ghost', name: undefined, active: false },
    ]);
  });

  it('can add the active agents of the product that are not members yet, by name', () => {
    expect(memberCandidates(team('t', 'x', 2, ['a1']), agents).map((agent) => agent.displayName)).toEqual(['Carla Costa']);
  });
});

describe('the name of a status, a topic or a team', () => {
  it('is trimmed, and between 1 and 100 characters', () => {
    expect(cleanName('  Esperando proveedor ')).toEqual({ ok: true, value: 'Esperando proveedor' });
    expect(cleanName('   ')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(cleanName('')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(cleanName('x'.repeat(100)).ok).toBe(true);
    expect(cleanName('x'.repeat(101))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });
});

describe('the level of a team', () => {
  it('is a whole number from 1', () => {
    expect(levelValue('1')).toBe(1);
    expect(levelValue(' 3 ')).toBe(3);
    for (const bad of ['', '0', '-1', '1.5', 'dos', '1e3', '9007199254740992']) expect(levelValue(bad)).toBeUndefined();
  });
});

describe('the customer identity form', () => {
  it('needs an issuer and a web address of the keys, trimmed, and at least one algorithm, always sent: leaving the field out means "all of them" for the API, which is never what none chosen says', () => {
    expect(identityDraft({ issuer: ' https://acme.test ', jwksUri: ' https://acme.test/.well-known/jwks.json ', algorithms: ['RS256', 'ES256'] })).toEqual({
      ok: true,
      value: { issuer: 'https://acme.test', jwksUri: 'https://acme.test/.well-known/jwks.json', algorithms: ['ES256', 'RS256'] },
    });
    expect(identityDraft({ issuer: 'https://acme.test', jwksUri: 'https://acme.test/jwks', algorithms: [] })).toEqual({ ok: false, field: 'algorithms' });
    expect(identityDraft({ issuer: 'https://acme.test', jwksUri: 'https://acme.test/jwks', algorithms: ['HS256'] })).toEqual({ ok: false, field: 'algorithms' }); // only the three the API knows count
    expect(identityDraft({ issuer: 'https://acme.test', jwksUri: 'https://acme.test/jwks', algorithms: ['ES256', 'RS256'] })).toEqual({
      ok: true,
      value: { issuer: 'https://acme.test', jwksUri: 'https://acme.test/jwks', algorithms: ['ES256', 'RS256'] },
    });
  });

  it.each([
    ['no issuer', { issuer: ' ', jwksUri: 'https://a.test/jwks', algorithms: [] }, 'issuer'],
    ['an issuer over 255 characters', { issuer: 'x'.repeat(256), jwksUri: 'https://a.test/jwks', algorithms: [] }, 'issuer'],
    ['no keys address', { issuer: 'https://a.test', jwksUri: '', algorithms: [] }, 'jwksUri'],
    ['a keys address that is not a web address', { issuer: 'https://a.test', jwksUri: 'not a url', algorithms: [] }, 'jwksUri'],
    ['a keys address that is not http(s)', { issuer: 'https://a.test', jwksUri: 'ftp://a.test/jwks', algorithms: [] }, 'jwksUri'],
    ['a keys address over 2048 characters', { issuer: 'https://a.test', jwksUri: `https://a.test/${'x'.repeat(2048)}`, algorithms: [] }, 'jwksUri'],
  ])('refuses %s, naming the field', (_label, draft, field) => {
    expect(identityDraft(draft as never)).toEqual({ ok: false, field });
  });
});

describe('the state of a configuration screen', () => {
  const base = { workspaceLoading: false, workspaceError: undefined, hasProduct: true, entitled: true, directoryError: undefined, directoryReady: true };

  it('is ready for the administrator of the product once the configuration is there', () => {
    expect(screenState(base)).toEqual({ state: 'ready' });
  });

  it('loads while the workspace or the configuration is on its way', () => {
    expect(screenState({ ...base, workspaceLoading: true })).toEqual({ state: 'loading' });
    expect(screenState({ ...base, directoryReady: false })).toEqual({ state: 'loading' });
  });

  it('fails with the code of the error of the workspace or of the configuration', () => {
    expect(screenState({ ...base, workspaceError: 'API_UNREACHABLE' })).toEqual({ state: 'error', code: 'API_UNREACHABLE' });
    expect(screenState({ ...base, directoryError: 'PRODUCT_NOT_FOUND', directoryReady: false })).toEqual({ state: 'error', code: 'PRODUCT_NOT_FOUND' });
  });

  it('says there is no product when the agent works in none', () => {
    expect(screenState({ ...base, hasProduct: false, entitled: false, directoryReady: false })).toEqual({ state: 'noProduct' });
  });

  it('is forbidden to whoever does not administer the product, and asks nothing of the configuration: it never shows it', () => {
    expect(screenState({ ...base, entitled: false })).toEqual({ state: 'forbidden' });
    expect(screenState({ ...base, entitled: false, directoryReady: false, directoryError: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' })).toEqual({ state: 'forbidden' });
  });
});

// Product decision (2026-10-09): a name of the configuration is measured in characters (code points of the NFC form), as the API counts them.
describe('the length of a name, in characters', () => {
  it('takes 100 characters outside the BMP and 100 accents typed as two code points, keeps the NFC form, and refuses one more', () => {
    expect(cleanName('\u{1F600}'.repeat(100))).toMatchObject({ ok: true });
    expect(cleanName('\u{1F600}'.repeat(101))).toEqual({ ok: false, reason: 'TOO_LONG' });
    expect(cleanName('e\u0301'.repeat(100))).toEqual({ ok: true, value: '\u00e9'.repeat(100) });
    expect(cleanName('e\u0301'.repeat(101))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });
});
