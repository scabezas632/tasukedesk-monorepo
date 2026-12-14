import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  listWorkflowVersionsQuerySchema,
  checkWorkflowAutomationsRequestSchema,
  publishWorkflowVersionRequestSchema,
  workflowAutomationCheckSchema,
  workflowVersionListSchema,
  workflowVersionPublishedSchema,
  workflowVersionSchema,
  workflowVersionSummarySchema,
} from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AT = '2026-10-07T12:00:00.000Z';

const summary = { id: ID, productId: PRODUCT, number: 2, publishedAt: AT, transitionCount: 11 };
const transition = { fromStatusId: ID, toStatusId: OTHER, conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: [PRODUCT] }, validators: ['NO_OPEN_ESCALATIONS'] };
const version = { id: ID, productId: PRODUCT, number: 2, publishedAt: AT, transitions: [transition, { ...transition, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: [] }] };

describe('workflowVersionSchema and workflowVersionSummarySchema (what a PRODUCT_ADMIN reads of the flow)', () => {
  it('accepts a version with its edges: between which statuses, who may run it and what must hold, all by id', () => {
    expect(workflowVersionSchema.parse(version)).toEqual(version);
  });

  it('accepts a summary: which version it is, when it was published and how many edges it has', () => {
    expect(workflowVersionSummarySchema.parse(summary)).toEqual(summary);
  });

  // A response schema is an allowlist (golden rule 7): bookkeeping never leaves, even if a use case handed it over by mistake.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(workflowVersionSchema.parse({ ...version, version: 3 }))).not.toContain('"version"');
    expect(JSON.stringify(workflowVersionSummarySchema.parse({ ...summary, transitions: [transition] }))).not.toContain('transitions');
  });

  it.each([
    ['a number that is not a whole number', { number: 1.5 }],
    ['a number of zero', { number: 0 }],
    ['an instant that is not one', { publishedAt: 'yesterday' }],
    ['a product that is not a UUID', { productId: 'product' }],
  ])('refuses %s', (_, change) => {
    expect(workflowVersionSummarySchema.safeParse({ ...summary, ...change }).success).toBe(false);
  });

  it.each([
    ['a role outside the roles of a product', { conditions: { ...transition.conditions, minimumRole: 'ROOT' } }],
    ['VIEWER, a role that never changes a status (ADR-0121)', { conditions: { ...transition.conditions, minimumRole: 'VIEWER' } }],
    ['a validator that does not exist', { validators: ['ANY'] }],
    ['a team that is not a UUID', { conditions: { ...transition.conditions, teamIds: ['ada'] } }],
  ])('refuses an edge with %s', (_, change) => {
    expect(workflowVersionSchema.safeParse({ ...version, transitions: [{ ...transition, ...change }] }).success).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(workflowVersionSchema)?.id).toBe('WorkflowVersion');
    expect(z.globalRegistry.get(workflowVersionSummarySchema)?.id).toBe('WorkflowVersionSummary');
    expect(z.globalRegistry.get(workflowVersionListSchema)?.id).toBe('WorkflowVersionList');
    expect(z.globalRegistry.get(workflowVersionPublishedSchema)?.id).toBe('WorkflowVersionPublished');
  });
});

describe('workflowVersionListSchema and listWorkflowVersionsQuerySchema (GET /v1/products/:productId/workflow-versions)', () => {
  it('is a page: the summaries, and where the next one begins (null on the last)', () => {
    expect(workflowVersionListSchema.parse({ items: [summary], nextCursor: null })).toEqual({ items: [summary], nextCursor: null });
    expect(workflowVersionListSchema.safeParse({ items: [summary] }).success).toBe(false);
  });

  it('reads the page from the query string (text) and refuses what nobody declared: the product is the path\'s', () => {
    expect(listWorkflowVersionsQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    for (const query of [{ limit: '0' }, { limit: '101' }, { cursor: '' }, { productId: PRODUCT }]) expect(listWorkflowVersionsQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
  });
});

describe('publishWorkflowVersionRequestSchema (POST /v1/products/:productId/workflow-versions, ADR-0020, ADR-0027)', () => {
  const request = { basedOnVersion: 1, transitions: [{ fromStatusId: ID, toStatusId: OTHER }] };

  it('takes the version the admin edited and the COMPLETE graph, each edge with optional conditions and validators', () => {
    expect(publishWorkflowVersionRequestSchema.parse(request)).toEqual(request);
    const full = { basedOnVersion: 3, transitions: [{ fromStatusId: ID, toStatusId: OTHER, conditions: { minimumRole: 'AGENT', assigneeOnly: false, teamIds: [PRODUCT] }, validators: ['NO_OPEN_ESCALATIONS'] }] };
    expect(publishWorkflowVersionRequestSchema.parse(full)).toEqual(full);
    expect(publishWorkflowVersionRequestSchema.parse({ ...request, transitions: [{ ...request.transitions[0], conditions: { minimumRole: null } }] }).transitions[0]?.conditions).toEqual({ minimumRole: null });
  });

  it('takes the ids in any letter case', () => {
    const loud = { basedOnVersion: 1, transitions: [{ fromStatusId: ID.toUpperCase(), toStatusId: OTHER.toUpperCase(), conditions: { teamIds: [PRODUCT.toUpperCase()] } }] };
    expect(publishWorkflowVersionRequestSchema.safeParse(loud).success).toBe(true);
  });

  // STRICT: the product is the path's, and a version is published whole: nothing else rides along (the number is the system's, one more than the one it is based on).
  it.each([
    ['no basis version', { basedOnVersion: undefined }],
    ['a basis version of zero', { basedOnVersion: 0 }],
    ['a basis version that is not a whole number', { basedOnVersion: 1.5 }],
    ['a basis version that is text', { basedOnVersion: '1' }],
    ['no edges', { transitions: [] }],
    ['more than a thousand edges', { transitions: Array.from({ length: 1001 }, () => request.transitions[0]) }],
    ['a number in the body', { number: 2 }],
    ['a product in the body', { productId: PRODUCT }],
    ['an edge with an id that is not a UUID', { transitions: [{ fromStatusId: 'new', toStatusId: OTHER }] }],
    ['an edge with an extra key', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, name: 'x' }] }],
    ['an edge with a role outside the roles of a product', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, conditions: { minimumRole: 'ROOT' } }] }],
    ['an edge whose least role is VIEWER (ADR-0121: a Lector never changes a status)', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, conditions: { minimumRole: 'VIEWER' } }] }],
    ['an edge with a condition nobody declared', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, conditions: { onlyOnMondays: true } }] }],
    ['an edge with more than a hundred teams', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, conditions: { teamIds: Array.from({ length: 101 }, () => PRODUCT) } }] }],
    ['an edge with a validator that does not exist', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, validators: ['ANY'] }] }],
  ])('refuses %s', (_, change) => {
    expect(publishWorkflowVersionRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(publishWorkflowVersionRequestSchema)?.id).toBe('PublishWorkflowVersionRequest');
  });
});

describe('checkWorkflowAutomationsRequestSchema (POST /v1/products/:productId/workflow-versions/automation-check, ADR-0144 §5)', () => {
  const draft = { transitions: [{ fromStatusId: ID, toStatusId: OTHER, conditions: { minimumRole: 'AGENT', assigneeOnly: true, teamIds: [PRODUCT] }, validators: ['NO_OPEN_ESCALATIONS'] }] };

  it('takes the complete graph of a draft, its edges as a version to publish has them', () => {
    expect(checkWorkflowAutomationsRequestSchema.parse(draft)).toEqual(draft);
  });

  it.each([
    ['no edges', { transitions: [] }],
    ['the version it is based on: it is compared with the current one', { basedOnVersion: 1 }],
    ['an edge with an extra key', { transitions: [{ fromStatusId: ID, toStatusId: OTHER, name: 'x' }] }],
  ])('refuses %s', (_, change) => {
    expect(checkWorkflowAutomationsRequestSchema.safeParse({ ...draft, ...change }).success).toBe(false);
  });

  it('answers the rules by id and name, each with the statuses it stops working from', () => {
    expect(workflowAutomationCheckSchema.safeParse({ items: [] }).success).toBe(true);
    expect(workflowAutomationCheckSchema.safeParse({ items: [{ id: ID, name: 'Urgentes a abierto', statusIds: [OTHER] }] }).success).toBe(true);
    expect(workflowAutomationCheckSchema.safeParse({ items: [{ id: ID, statusIds: [OTHER] }] }).success).toBe(false);
  });
});
