import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  listWorkflowVersionsQuerySchema,
  workflowVersionListSchema,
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
    ['a validator that does not exist', { validators: ['ANY'] }],
    ['a team that is not a UUID', { conditions: { ...transition.conditions, teamIds: ['ada'] } }],
  ])('refuses an edge with %s', (_, change) => {
    expect(workflowVersionSchema.safeParse({ ...version, transitions: [{ ...transition, ...change }] }).success).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(workflowVersionSchema)?.id).toBe('WorkflowVersion');
    expect(z.globalRegistry.get(workflowVersionSummarySchema)?.id).toBe('WorkflowVersionSummary');
    expect(z.globalRegistry.get(workflowVersionListSchema)?.id).toBe('WorkflowVersionList');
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
