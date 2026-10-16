import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addTeamMemberRequestSchema, changeTeamLevelRequestSchema, createTeamRequestSchema, listTeamsQuerySchema, renameTeamRequestSchema, teamCreatedSchema, teamListSchema, teamSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const aTeam = { id: ID, productId: PRODUCT, name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [ID] };

describe('teamSchema (what a PRODUCT_ADMIN reads of a team)', () => {
  it('accepts a team with its level, whether it is the help desk and its members by id', () => {
    expect(teamSchema.parse(aTeam)).toEqual(aTeam);
    expect(teamSchema.parse({ ...aTeam, level: 2, helpDesk: false, memberIds: [] }).memberIds).toEqual([]);
  });

  // A response schema is an allowlist (golden rule 7): bookkeeping never leaves, even if a use case handed it over by mistake.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(teamSchema.parse({ ...aTeam, version: 3, members: [ID] }))).not.toMatch(/version|"members"/);
  });

  it.each([
    ['an id that is not a UUID', { id: 'team' }],
    ['a product that is not a UUID', { productId: 'product' }],
    ['a level that is not a whole number', { level: 1.5 }],
    ['a member that is not a UUID', { memberIds: ['ada'] }],
    ['no help desk flag', { helpDesk: undefined }],
  ])('refuses %s', (_, change) => {
    expect(teamSchema.safeParse({ ...aTeam, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(teamSchema)?.id).toBe('Team');
    expect(z.globalRegistry.get(teamListSchema)?.id).toBe('TeamList');
    expect(z.globalRegistry.get(teamCreatedSchema)?.id).toBe('TeamCreated');
  });
});

describe('teamListSchema and listTeamsQuerySchema (GET /v1/products/:productId/teams)', () => {
  it('is a page: the teams, and where the next one begins (null on the last)', () => {
    expect(teamListSchema.parse({ items: [aTeam], nextCursor: null })).toEqual({ items: [aTeam], nextCursor: null });
    expect(teamListSchema.safeParse({ items: [aTeam] }).success).toBe(false);
  });

  it('reads the page from the query string (text) and refuses what nobody declared: the product is the path\'s', () => {
    expect(listTeamsQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    for (const query of [{ limit: '0' }, { limit: '101' }, { cursor: '' }, { productId: PRODUCT }]) expect(listTeamsQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
  });
});

describe('createTeamRequestSchema (POST /v1/products/:productId/teams, ADR-0019, ADR-0025)', () => {
  const request = { name: 'Mesa de ayuda', level: 1 };

  it('takes a name, trimmed as the domain keeps it, and a level of 1 (the help desk) or more', () => {
    expect(createTeamRequestSchema.parse(request)).toEqual(request);
    expect(createTeamRequestSchema.parse({ name: '  Facturación  ', level: 2 }).name).toBe('Facturación');
  });

  // STRICT: the product is the path's, and the members are added one by one (each must hold a role in the product), so nothing else rides along.
  it.each([
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a level of zero', { level: 0 }],
    ['a negative level', { level: -1 }],
    ['a level that is not a whole number', { level: 1.5 }],
    ['a level that is text', { level: '2' }],
    ['no level', { level: undefined }],
    ['a product in the body', { productId: PRODUCT }],
    ['members in the body', { members: [ID] }],
  ])('refuses %s', (_, change) => {
    expect(createTeamRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(createTeamRequestSchema)?.id).toBe('CreateTeamRequest');
  });
});

describe('addTeamMemberRequestSchema (POST /v1/teams/:teamId/members, ADR-0017)', () => {
  it('takes the id of the agent, in any letter case, and nothing else', () => {
    expect(addTeamMemberRequestSchema.parse({ agentId: ID })).toEqual({ agentId: ID });
    expect(addTeamMemberRequestSchema.parse({ agentId: ID.toUpperCase() }).agentId).toBe(ID.toUpperCase());
  });

  it.each([
    ['no agent', {}],
    ['an agent that is not a UUID', { agentId: 'ada@example.test' }],
    ['an agent that is not text', { agentId: 7 }],
    ['a team in the body', { agentId: ID, teamId: PRODUCT }],
    ['a role in the body', { agentId: ID, role: 'AGENT' }],
  ])('refuses %s', (_, request) => {
    expect(addTeamMemberRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(addTeamMemberRequestSchema)?.id).toBe('AddTeamMemberRequest');
  });
});

describe('changeTeamLevelRequestSchema (PUT /v1/teams/:teamId/level, ADR-0025)', () => {
  it('takes a level of 1 (the help desk) or more', () => {
    expect(changeTeamLevelRequestSchema.parse({ level: 1 })).toEqual({ level: 1 });
    expect(changeTeamLevelRequestSchema.parse({ level: 3 })).toEqual({ level: 3 });
  });

  it.each([
    ['no level', {}],
    ['a level of zero', { level: 0 }],
    ['a level that is not a whole number', { level: 1.5 }],
    ['a level that is text', { level: '2' }],
    ['a name in the body', { level: 2, name: 'Other' }],
  ])('refuses %s', (_, request) => {
    expect(changeTeamLevelRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(changeTeamLevelRequestSchema)?.id).toBe('ChangeTeamLevelRequest');
  });
});

describe('renameTeamRequestSchema (PUT /v1/teams/:teamId/name)', () => {
  it('takes a name, trimmed and in one Unicode form as the domain keeps it', () => {
    expect(renameTeamRequestSchema.parse({ name: '  Soporte N2 ' })).toEqual({ name: 'Soporte N2' });
  });

  it.each([
    ['no name', {}],
    ['a blank name', { name: ' \n ' }],
    ['a name of 101 characters', { name: 'x'.repeat(101) }],
    ['a level in the body', { name: 'Soporte', level: 2 }],
  ])('refuses %s (strict)', (_, request) => {
    expect(renameTeamRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(renameTeamRequestSchema)?.id).toBe('RenameTeamRequest');
  });
});
