import { describe, expect, it } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import { applicationAt, applicationsOf, applicationInUse, landingPath, redirectFor, staysInProduct } from '../applications';

const me = (overrides: Partial<AgentMe>): AgentMe =>
  ({ kind: 'AGENT', id: 'a', displayName: 'Ada', active: true, platformAdmin: false, memberships: [], knowledgeMemberships: [], teamIds: [], ...overrides }) as AgentMe;
const desk = me({ memberships: [{ productId: 'p1', role: 'AGENT' }] });
const viewer = me({ memberships: [{ productId: 'p1', role: 'VIEWER' }] });
const dojo = me({ knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] });
const both = me({ memberships: [{ productId: 'p1', role: 'AGENT' }], knowledgeMemberships: [{ productId: 'p2', role: 'EDITOR' }] });
const owner = me({ platformAdmin: true });
const ownerWriter = me({ platformAdmin: true, knowledgeMemberships: [{ productId: 'p1', role: 'EDITOR' }] });
const newcomer = me({});

// ADR-0170 §8, §9: with a role in Desk an agent sees both applications; with only a role in Dojo, never Desk.
describe('the applications of an agent', () => {
  it.each<[string, AgentMe, string[]]>([
    ['a role in Desk', desk, ['desk', 'dojo']],
    ['the least role in Desk', viewer, ['desk', 'dojo']],
    ['roles in both', both, ['desk', 'dojo']],
    ['only a role in Dojo', dojo, ['dojo']],
    ['the mark of the organization alone, which opens no product', owner, ['desk']],
    ['the mark and a role in Dojo', ownerWriter, ['desk', 'dojo']],
    ['no role yet', newcomer, ['desk']],
  ])('with %s', (_, agent, expected) => {
    expect(applicationsOf(agent)).toEqual(expected);
  });

  it('reads an API of before Dojo, which says nothing of its roles, as none', () => {
    const before = { ...desk };
    delete before.knowledgeMemberships;
    expect(applicationsOf(before)).toEqual(['desk', 'dojo']);
    expect(applicationsOf({ ...before, memberships: [] })).toEqual(['desk']);
  });
});

describe('the application of an address', () => {
  it.each<[string, string | undefined]>([
    ['/dojo', 'dojo'], ['/dojo/', 'dojo'], ['/dojo/articles/1', 'dojo'], ['/dojos', 'desk'], ['/inbox', 'desk'], ['/platform/agents', 'desk'],
    ['/', undefined], ['/profile', undefined], ['/changelog', undefined],
  ])('%s is of %s', (path, application) => {
    expect(applicationAt(path)).toBe(application);
  });

  it('keeps the last one used on a page of neither, when the agent has it', () => {
    expect(applicationInUse('/profile', 'dojo', ['desk', 'dojo'])).toBe('dojo');
    expect(applicationInUse('/profile', 'desk', ['dojo'])).toBe('dojo');
    expect(applicationInUse('/inbox', 'dojo', ['desk', 'dojo'])).toBe('desk');
    expect(applicationInUse('/profile', 'desk', [])).toBe('desk'); // who the agent is has not been read yet
  });
});

describe('where an agent goes', () => {
  it.each<[string, AgentMe, string, string | undefined]>([
    ['only Dojo, on a page of Desk', dojo, '/inbox', '/dojo'],
    ['only Dojo, on a ticket', dojo, '/inbox/t1', '/dojo'],
    ['only Dojo, on its own pages', dojo, '/dojo', undefined],
    ['only Dojo, on their profile', dojo, '/profile', undefined],
    ['Desk without a product, on Dojo', owner, '/dojo', '/'],
    ['both, anywhere', both, '/dojo', undefined],
    ['both, anywhere else', both, '/inbox', undefined],
  ])('%s', (_, agent, path, to) => {
    expect(redirectFor(agent, path)).toBe(to);
  });

  it('lands on their initial view, and on Dojo with nothing else', () => {
    expect(landingPath(dojo)).toBe('/dojo');
    expect(landingPath(me({ memberships: desk.memberships, preferences: { initialView: 'assigned' } as AgentMe['preferences'] }))).toBe('/assigned');
    expect(landingPath(both)).toBe('/inbox');
    expect(landingPath(undefined)).toBe('/inbox');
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

  it('promises nothing without a product or without knowing who the agent is', () => {
    expect(staysInProduct({ me: both, from: 'desk', productId: undefined, deskProductId: undefined })).toBe(false);
    expect(staysInProduct({ me: undefined, from: 'desk', productId: 'p1', deskProductId: 'p1' })).toBe(false);
    expect(staysInProduct({ me: both, from: 'dojo', productId: undefined, deskProductId: undefined })).toBe(false);
  });
});
