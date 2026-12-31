import { describe, expect, it } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import { APPLICATIONS, applicationsAt, applicationsOf, applicationInUse, landingPath, productDetour, redirectFor, staysInProduct } from '../applications';

const me = (overrides: Partial<AgentMe>): AgentMe =>
  ({ kind: 'AGENT', id: 'a', displayName: 'Ada', active: true, platformAdmin: false, memberships: [], knowledgeMemberships: [], teamIds: [], ...overrides }) as AgentMe;
const desk = me({ memberships: [{ productId: 'p1', role: 'AGENT' }] });
const viewer = me({ memberships: [{ productId: 'p1', role: 'VIEWER' }] });
const dojo = me({ knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] });
const both = me({ memberships: [{ productId: 'p1', role: 'AGENT' }], knowledgeMemberships: [{ productId: 'p2', role: 'EDITOR' }] });
const owner = me({ platformAdmin: true });
const ownerWriter = me({ platformAdmin: true, knowledgeMemberships: [{ productId: 'p1', role: 'EDITOR' }] });
const newcomer = me({});
const publisher = me({ bulletinPublisher: true });
const officer = me({ privacyOfficer: true });
const officerWriter = me({ privacyOfficer: true, knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] });
const publisherWriter = me({ bulletinPublisher: true, knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] });

// ADR-0170 §8, §9: with a role in Desk an agent sees both applications; with only a role in Dojo, never Desk.
describe('the applications of an agent', () => {
  // ADR-0173 §1, §9: Shirase comes with any role in Desk, the role Publicador or the mark of the organization; a role in Dojo does not give it.
  it.each<[string, AgentMe, string[]]>([
    ['a role in Desk', desk, ['desk', 'dojo', 'shirase']],
    ['the least role in Desk', viewer, ['desk', 'dojo', 'shirase']],
    ['roles in both', both, ['desk', 'dojo', 'shirase']],
    ['only a role in Dojo', dojo, ['dojo']],
    ['the mark of the organization alone, which opens no product', owner, ['desk', 'shirase']],
    ['the mark and a role in Dojo', ownerWriter, ['desk', 'dojo', 'shirase']],
    ['the mark and the role Publicador', me({ platformAdmin: true, bulletinPublisher: true }), ['desk', 'shirase']],
    ['only the role Publicador', publisher, ['shirase']],
    ['the role Publicador and a role in Dojo', publisherWriter, ['dojo', 'shirase']],
    ['no role yet', newcomer, ['desk']],
    // ADR-0191 §2: «Privacidad» is a page of Desk, so the permission opens it there whatever else the agent has.
    ['only the personal data requests', officer, ['desk']],
    ['the personal data requests and a role in Dojo', officerWriter, ['desk', 'dojo']],
    ['the personal data requests and the role Publicador', me({ privacyOfficer: true, bulletinPublisher: true }), ['desk', 'shirase']],
  ])('with %s', (_, agent, expected) => {
    expect(applicationsOf(agent)).toEqual(expected);
  });

  it('reads an API of before Dojo, which says nothing of its roles, as none', () => {
    const before = { ...desk };
    delete before.knowledgeMemberships;
    expect(applicationsOf(before)).toEqual(['desk', 'dojo', 'shirase']);
    expect(applicationsOf({ ...before, memberships: [] })).toEqual(['desk']);
  });
});

describe('the applications where an address is read', () => {
  it.each<[string, readonly string[]]>([
    ['/dojo', ['dojo']], ['/dojo/', ['dojo']], ['/dojo/articles/1', ['dojo']], ['/dojos', ['desk']], ['/inbox', ['desk']], ['/', ['desk']],
    ['/shirase', ['shirase']], ['/shirase/', ['shirase']], ['/shirase/components', ['shirase']], ['/shirases', ['desk']],
    ['/profile', APPLICATIONS], ['/changelog', APPLICATIONS],
    // The configuration of the organization that the three use.
    ['/platform/products', APPLICATIONS], ['/platform/product-groups/g1/identity', APPLICATIONS], ['/platform/brand', APPLICATIONS], ['/platform/agents/', APPLICATIONS],
    ['/platform/identity-providers', APPLICATIONS], ['/platform/personal-access-tokens', APPLICATIONS],
    // The one of the product, which Shirase does not have, and the look of its status pages, which Dojo does not (ADR-0173 §8, §9).
    ['/product/topics', ['desk', 'dojo']], ['/product/brand?product=p1', ['desk', 'dojo']], ['/product/identity', ['desk', 'dojo']], ['/platform/public-pages', ['desk', 'shirase']],
    // What serves only the tickets, though its section has a page of the others.
    ['/product/form', ['desk']], ['/product/public-pages', ['desk']], ['/platform/api-keys', ['desk']], ['/platform/widget-appearance', ['desk']], ['/platform/mailboxes', ['desk']],
  ])('%s: %s', (path, applications) => {
    expect(applicationsAt(path)).toEqual(applications);
  });

  it.each(['/profile', '/platform/agents', '/product/topics'])('keeps the last one used on %s, when the agent has it', (path) => {
    expect(applicationInUse(path, 'dojo', ['desk', 'dojo'])).toBe('dojo');
    expect(applicationInUse(path, 'desk', ['desk', 'dojo'])).toBe('desk');
    expect(applicationInUse(path, 'desk', ['dojo'])).toBe('dojo');
    expect(applicationInUse(path, 'dojo', ['desk'])).toBe('desk');
    expect(applicationInUse(path, 'desk', [])).toBe('desk'); // who the agent is has not been read yet
  });

  it('is the one of the address on a page of one of them, whichever was used last', () => {
    expect(applicationInUse('/inbox', 'dojo', ['desk', 'dojo'])).toBe('desk');
    expect(applicationInUse('/', 'dojo', ['desk', 'dojo'])).toBe('desk'); // the root lands on a view of Desk
    expect(applicationInUse('/', 'desk', ['dojo'])).toBe('dojo');
  });
});

describe('the pages read in either, with Shirase', () => {
  it.each(['/profile', '/changelog', '/platform/agents', '/platform/public-pages'])('%s keeps Shirase when it was the last one used', (path) => {
    expect(applicationInUse(path, 'shirase', ['desk', 'dojo', 'shirase'])).toBe('shirase');
  });

  it('reads in Desk what the last one used does not share, as the configuration of a product in Shirase', () => {
    for (const path of ['/product/topics', '/platform/api-keys']) expect(applicationInUse(path, 'shirase', ['desk', 'dojo', 'shirase']), path).toBe('desk');
    expect(applicationInUse('/platform/public-pages', 'dojo', ['desk', 'dojo', 'shirase'])).toBe('desk');
    expect(applicationInUse('/product/topics', 'shirase', [])).toBe('desk');
  });

  it('falls back from a remembered Shirase the agent no longer has', () => {
    expect(applicationInUse('/profile', 'shirase', ['dojo'])).toBe('dojo');
  });
});

describe('where an agent goes', () => {
  it.each<[string, AgentMe, string, string | undefined]>([
    ['only Dojo, on a page of Desk', dojo, '/inbox', '/dojo'],
    ['only Dojo, on a ticket', dojo, '/inbox/t1', '/dojo'],
    ['only Dojo, on its own pages', dojo, '/dojo', undefined],
    ['only Dojo, on their profile', dojo, '/profile', undefined],
    ['only Dojo, at the root, which lands there by itself', dojo, '/', undefined],
    ['only Dojo, on the configuration of the product that both use', dojo, '/product/topics', '/dojo'],
    ['only Dojo, on the one of the organization', dojo, '/platform/agents', '/dojo'],
    ['both, on the configuration that both use', both, '/platform/agents', undefined],
    ['Desk without a product, on Dojo', owner, '/dojo', '/'],
    ['both, anywhere', both, '/dojo', undefined],
    ['both, anywhere else', both, '/inbox', undefined],
    ['only Publicador, on Shirase', publisher, '/shirase/components', undefined],
    ['only Publicador, on a ticket', publisher, '/inbox/t1', '/shirase/bulletins'],
    ['only Publicador, on Dojo', publisher, '/dojo', '/shirase/bulletins'],
    ['only Publicador, on the configuration that Shirase shares with Desk', publisher, '/platform/agents', '/shirase/bulletins'],
    ['only Publicador, on their profile', publisher, '/profile', undefined],
    ['only Publicador, at the root, which lands there by itself', publisher, '/', undefined],
    ['only Dojo, on Shirase', dojo, '/shirase/components', '/dojo'],
    ['Publicador and Dojo, on Desk', publisherWriter, '/inbox', '/dojo'],
    ['no role yet, on Shirase', newcomer, '/shirase', '/'],
  ])('%s', (_, agent, path, to) => {
    expect(redirectFor(agent, path)).toBe(to);
  });

  it('lands on their initial view, and on Dojo with nothing else', () => {
    expect(landingPath(dojo)).toBe('/dojo');
    expect(landingPath(me({ memberships: desk.memberships, preferences: { initialView: 'assigned' } as AgentMe['preferences'] }))).toBe('/assigned');
    expect(landingPath(both)).toBe('/inbox');
    expect(landingPath(undefined)).toBe('/inbox');
    expect(landingPath(publisher)).toBe('/shirase/bulletins');
    expect(landingPath(publisherWriter)).toBe('/dojo');
    // The queue of tickets is not for who only attends the personal data requests.
    expect(landingPath(officer)).toBe('/platform/privacy');
    expect(landingPath(officerWriter)).toBe('/platform/privacy');
    expect(landingPath(me({ privacyOfficer: true, memberships: desk.memberships }))).toBe('/inbox');
    expect(landingPath(me({ privacyOfficer: true, platformAdmin: true }))).toBe('/inbox');
  });
});

// The configuration of the product that both use is about Desk's product in use. Dojo's can be one where the agent has nothing in Desk.
describe('a page about another product than the one Dojo names', () => {
  const where = { application: 'dojo', path: '/product/brand', productId: 'p2', deskProductId: 'p1' } as const;

  it('is left for the start of Dojo', () => {
    expect(productDetour(where)).toBe('/dojo');
  });

  it.each<[string, Partial<Parameters<typeof productDetour>[0]>]>([
    ['the same product', { deskProductId: 'p2' }],
    ['Desk', { application: 'desk' }],
    ['a page of the organization', { path: '/platform/agents' }],
    ['a page of Dojo', { path: '/dojo/settings' }],
    ['the products of Dojo not read yet', { productId: undefined }],
    ['the products of Desk not read yet', { deskProductId: undefined }],
  ])('is not left with %s', (_, change) => {
    expect(productDetour({ ...where, ...change })).toBeUndefined();
  });
});

// What the switcher promises («Al cambiar sigues en…»): only when the other application shows the same product.
describe('the product kept when the application changes', () => {
  it.each<[string, AgentMe, string, string, boolean]>([
    ['Desk to Dojo with a role in Desk in it: every member reads what is published', desk, 'desk', 'p1', true],
    ['Desk to Dojo with a role in Dojo in it', both, 'desk', 'p2', true],
    ['Desk to Dojo with no role in it, as the administrator of the organization', ownerWriter, 'desk', 'p9', false],
  ])('%s', (_, agent, from, productId, kept) => {
    expect(staysInProduct({ me: agent, from: from as 'desk', productId, deskProductId: productId })).toBe(kept);
  });

  it('keeps it from Dojo to Desk only when Desk would show that same product', () => {
    expect(staysInProduct({ me: both, from: 'dojo', productId: 'p1', deskProductId: 'p1' })).toBe(true);
    expect(staysInProduct({ me: both, from: 'dojo', productId: 'p2', deskProductId: 'p1' })).toBe(false);
  });

  // ADR-0173 §1: Shirase has no product; coming back from it keeps the one that was open.
  it.each<[string, AgentMe, string, string | undefined, boolean]>([
    ['back to Desk with the product it opens', both, 'p1', 'p1', true],
    ['back to a Desk that would open another', both, 'p2', 'p1', false],
    ['back to Dojo alone, with a role in it in that product', publisherWriter, 'p1', undefined, true],
    ['back to Dojo alone, with no role in that product', publisherWriter, 'p9', undefined, false],
  ])('from Shirase: %s', (_, agent, productId, deskProductId, kept) => {
    expect(staysInProduct({ me: agent, from: 'shirase', productId, deskProductId })).toBe(kept);
  });

  it('promises nothing without a product or without knowing who the agent is', () => {
    expect(staysInProduct({ me: both, from: 'desk', productId: undefined, deskProductId: undefined })).toBe(false);
    expect(staysInProduct({ me: undefined, from: 'desk', productId: 'p1', deskProductId: 'p1' })).toBe(false);
    expect(staysInProduct({ me: both, from: 'dojo', productId: undefined, deskProductId: undefined })).toBe(false);
  });
});
