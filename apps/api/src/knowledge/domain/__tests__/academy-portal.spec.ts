import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ACADEMY_PORTAL_CHANGED, AcademyPortal, MAX_PORTAL_ACCOUNT_NAME, MAX_PORTAL_LINKS, MAX_PORTAL_WELCOME_TEXT } from '../academy-portal.js';
import type { AcademyPortalChanges, AcademyPortalSetting } from '../academy-portal.js';
import { AcademyPortalNotReadyError, InvalidAcademyPortalError } from '../academy-portal.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GROUP = '00000000-0000-7000-8000-0000000000ba';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-28T12:00:00.000Z');
const ctx = (now = NOW) => new DefaultDomainContextFactory(new FakeClock(now), new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] } });

/** What the installation has for it, and that its owner says how it signs its customers. */
const READY: AcademyPortalSetting = { domains: ['academia.example.com', 'academy.example.org'], identified: true };
const COMPLETE = { domain: 'academia.example.com', accountName: 'iBuilder', signInUrl: 'https://app.example.com/academia/entrar' } as const;
const OFF = { on: false, name: null, domain: null, accountName: null, signInUrl: null, language: 'es', welcome: { title: { es: '', en: '' }, text: { es: '', en: '' } }, links: [], headerColor: null };

const ofProduct = () => AcademyPortal.initial({ productId: PRODUCT });
const ofGroup = () => AcademyPortal.initial({ groupId: GROUP });
const changed = (portal: AcademyPortal, changes: AcademyPortalChanges, setting = READY): AcademyPortal => {
  expectOk(portal.change(changes, ctx(), setting));
  return portal;
};
const refused = (changes: AcademyPortalChanges, portal = ofProduct()) => {
  const { field, reason } = expectErr(portal.change(changes, ctx(), READY), InvalidAcademyPortalError);
  expect(portal.values).toEqual(OFF);
  expect(portal.pullEvents()).toEqual([]);
  return [field, reason];
};

/** ADR-0176 §1-§3: «Portal de la academia», of a product or of a group. */
describe('the portal of an academy', () => {
  it('is off and says nothing until somebody sets it up', () => {
    for (const [portal, id] of [[ofProduct(), PRODUCT], [ofGroup(), GROUP]] as const) {
      expect([portal.id, portal.version, portal.values]).toEqual([id, 0, OFF]);
      expect(portal.toSnapshot()).toMatchObject({ updatedAt: null, updatedBy: null });
    }
  });

  it('is turned on once it says where it is, which account opens it and where that account is', () => {
    const portal = changed(ofProduct(), { ...COMPLETE, on: true });
    expect(portal.values).toEqual({ ...OFF, ...COMPLETE, on: true });
    expect(portal.toSnapshot()).toMatchObject({ owner: { productId: PRODUCT }, updatedAt: NOW, updatedBy: ANA });
  });

  it('knows since when it is on: one that was off meanwhile is on since later', () => {
    const [later, muchLater] = [new Date(NOW.getTime() + 1_000), new Date(NOW.getTime() + 2_000)];
    const portal = changed(ofProduct(), COMPLETE);
    const since = (changes: AcademyPortalChanges, now: Date) => {
      expectOk(portal.change(changes, ctx(now), READY));
      return portal.toSnapshot().onSince;
    };
    expect([portal.toSnapshot().onSince, since({ on: true }, NOW), since({ language: 'en' }, later), since({ on: true }, later)]).toEqual([null, NOW, NOW, NOW]);
    expect([since({ on: false }, later), since({ on: true }, muchLater)]).toEqual([null, muchLater]);
  });

  it('is on since later once it moves to another domain, where nobody has entered', () => {
    const later = new Date(NOW.getTime() + 1_000);
    const portal = changed(ofProduct(), { ...COMPLETE, on: true });
    expectOk(portal.change({ domain: 'academy.example.org' }, ctx(later), READY));
    expect(portal.toSnapshot().onSince).toEqual(later);
  });

  it('tells every thing that is missing to turn it on, and stays off', () => {
    const missing = (changes: AcademyPortalChanges, setting = READY) => {
      const portal = ofProduct();
      const error = expectErr(portal.change({ ...changes, on: true }, ctx(), setting), AcademyPortalNotReadyError);
      expect(portal.values).toEqual(OFF);
      expect(error.problemMembers).toEqual({ missing: [...error.missing] });
      return error.missing;
    };
    expect(missing({}, { domains: [], identified: false })).toEqual(['domain', 'accountName', 'signInUrl', 'identity']);
    expect(missing({ accountName: 'iBuilder' })).toEqual(['domain', 'signInUrl']);
    expect(missing(COMPLETE, { ...READY, identified: false })).toEqual(['identity']);
  });

  it('is not turned on in a domain that the installation no longer has', () => {
    const portal = changed(ofProduct(), COMPLETE);
    expect(expectErr(portal.change({ on: true }, ctx(), { ...READY, domains: ['academy.example.org'] }), AcademyPortalNotReadyError).missing).toEqual(['domain']);
  });

  it('keeps what it needs while it is on, and is still changed and turned off when something outside it is gone', () => {
    const portal = changed(ofProduct(), { ...COMPLETE, on: true });
    for (const [changes, missing] of [[{ domain: null }, 'domain'], [{ accountName: ' ' }, 'accountName'], [{ signInUrl: '' }, 'signInUrl']] as const) {
      expect(expectErr(portal.change(changes, ctx(), READY), AcademyPortalNotReadyError).missing).toEqual([missing]);
    }
    const gone: AcademyPortalSetting = { domains: [], identified: false };
    changed(portal, { language: 'en' }, gone);
    changed(portal, { on: false, domain: null }, gone);
    expect(portal.values).toMatchObject({ on: false, domain: null, language: 'en', accountName: 'iBuilder' });
  });

  it('takes only a domain of the installation', () => {
    expect(refused({ domain: 'otra.example.com' })).toEqual(['domain', 'INVALID']);
    expect(changed(ofProduct(), { domain: 'academy.example.org' }).values.domain).toBe('academy.example.org');
  });

  it('has a name of its own only when it is of a group: a product already named its academy', () => {
    expect(changed(ofGroup(), { name: ' Academia Capacitacio\u0301n ' }).values.name).toBe('Academia Capacitaci\u00f3n');
    expect(changed(ofGroup(), { name: '  ' }).values.name).toBeNull();
    expect(refused({ name: 'Academia' })).toEqual(['name', 'INVALID']);
    expect(refused({ name: 'x'.repeat(81) }, ofGroup())).toEqual(['name', 'TOO_LONG']);
  });

  it('keeps the name of the account on one line and with a bounded length', () => {
    expect(changed(ofProduct(), { accountName: ` ${'👋'.repeat(MAX_PORTAL_ACCOUNT_NAME)} ` }).values.accountName).toBe('👋'.repeat(MAX_PORTAL_ACCOUNT_NAME));
    expect(refused({ accountName: 'x'.repeat(MAX_PORTAL_ACCOUNT_NAME + 1) })).toEqual(['accountName', 'TOO_LONG']);
    expect(refused({ accountName: 'Mi\ncuenta' })).toEqual(['accountName', 'INVALID']);
  });

  it.each(['http://app.example.com/entrar', 'javascript:alert(1)', 'data:text/html,x', '//app.example.com', '/entrar', 'https://ana:clave@app.example.com/', 'nada'])('leads nowhere but to a secure address: %s', (url) => {
    expect(refused({ signInUrl: url })).toEqual(['signInUrl', 'INVALID']);
    expect(refused({ links: [{ label: { es: 'Inicio', en: '' }, url }] })).toEqual(['links.0.url', 'INVALID']);
  });

  it('keeps an address as a browser writes it, whole', () => {
    expect(changed(ofProduct(), { signInUrl: ' HTTPS://App.example.com?a=1#/entrar ' }).values.signInUrl).toBe('https://app.example.com/?a=1#/entrar');
    expect(refused({ signInUrl: `https://app.example.com/${'x'.repeat(500)}` })).toEqual(['signInUrl', 'TOO_LONG']);
  });

  it('welcomes with a title and a text in each language, whose lines stay apart', () => {
    const welcome = { title: { es: ' Aprende a tu ritmo ', en: 'Learn' }, text: { es: ' Una\r\ndos\u2028tres ', en: '' } };
    expect(changed(ofProduct(), { welcome }).values.welcome).toEqual({ title: { es: 'Aprende a tu ritmo', en: 'Learn' }, text: { es: 'Una\ndos\ntres', en: '' } });
    expect(refused({ welcome: { ...welcome, title: { es: 'Una\ndos', en: '' } } })).toEqual(['welcome.title.es', 'INVALID']);
    expect(refused({ welcome: { ...welcome, title: { es: '', en: 'x'.repeat(101) } } })).toEqual(['welcome.title.en', 'TOO_LONG']);
    expect(refused({ welcome: { ...welcome, text: { es: '', en: 'x'.repeat(MAX_PORTAL_WELCOME_TEXT + 1) } } })).toEqual(['welcome.text.en', 'TOO_LONG']);
  });

  it('has up to three links in its header, each with an address and a word in some language', () => {
    const link = (es: string, en = '', url = 'https://example.com/ayuda') => ({ label: { es, en }, url });
    const links = [link(' Inicio '), link('', 'Help'), link('Ventas', 'Sales')];
    expect(changed(ofProduct(), { links }).values.links).toEqual([link('Inicio'), link('', 'Help'), link('Ventas', 'Sales')]);
    expect(refused({ links: Array.from({ length: MAX_PORTAL_LINKS + 1 }, () => link('Inicio')) })).toEqual(['links', 'TOO_LONG']);
    expect(refused({ links: [link('Inicio'), link(' ')] })).toEqual(['links.1.label.es', 'REQUIRED']);
    expect(refused({ links: [link('Inicio', '', ' ')] })).toEqual(['links.0.url', 'REQUIRED']);
    expect(refused({ links: [link('Inicio', 'x'.repeat(41))] })).toEqual(['links.0.label.en', 'TOO_LONG']);
  });

  it('has a colour of its own for its header, or that of the brand (ADR-0183)', () => {
    const portal = changed(ofProduct(), { headerColor: '#1E3A8A' });
    expect(portal.values.headerColor).toBe('#1e3a8a');
    expect(portal.pullEvents().map(({ payload }) => payload)).toEqual([{ productId: PRODUCT, keys: ['headerColor'], on: false }]);
    changed(portal, { headerColor: '#1e3a8A', language: 'es' });
    changed(portal, {});
    expect([portal.values.headerColor, portal.pullEvents()]).toEqual(['#1e3a8a', []]);
    expect(changed(portal, { headerColor: null }).values.headerColor).toBeNull();
  });

  it.each(['', 'blue', '#fff', '#1e3a8a80', '1e3a8a', '#1e3a8a;}body{display:none'])('takes no colour but a whole one: «%s»', (headerColor) => {
    expect(refused({ headerColor })).toEqual(['headerColor', 'INVALID']);
  });

  it('records one event that names what changed and whether it is on, and never an address nor a text', () => {
    const portal = changed(ofGroup(), { ...COMPLETE, on: true, name: 'Academia Norte', welcome: { title: { es: 'Hola', en: '' }, text: { es: 'Aprende', en: '' } } });
    changed(portal, { on: false });
    const events = portal.pullEvents();
    expect(events.map(({ type, aggregateId, productId, payload }) => [type, aggregateId, productId, payload])).toEqual([
      [ACADEMY_PORTAL_CHANGED, GROUP, null, { groupId: GROUP, keys: ['on', 'name', 'domain', 'accountName', 'signInUrl', 'welcome'], on: true }],
      [ACADEMY_PORTAL_CHANGED, GROUP, null, { groupId: GROUP, keys: ['on'], on: false }],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/example\.com|iBuilder|Norte|Hola|Aprende/);
    const [event] = changed(ofProduct(), { language: 'browser' }).pullEvents();
    expect(event).toMatchObject({ aggregateType: 'AcademyPortal', productId: PRODUCT, payload: { productId: PRODUCT, keys: ['language'], on: false } });
  });

  it('records nothing when it stays as it was', () => {
    const portal = changed(ofProduct(), { ...COMPLETE, links: [{ label: { es: 'Inicio', en: '' }, url: 'https://example.com' }] });
    portal.pullEvents();
    changed(portal, { ...COMPLETE, accountName: ' iBuilder ', links: [{ label: { es: 'Inicio ', en: '' }, url: 'https://example.com/' }] });
    changed(portal, {});
    expect(portal.pullEvents()).toEqual([]);
  });
});
