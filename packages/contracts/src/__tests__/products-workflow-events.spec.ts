import { describe, expect, it } from 'vitest';
import { productsWorkflowEventSchemas } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const WORKFLOW = '00000000-0000-7000-8000-0000000000bb';

const schema = productsWorkflowEventSchemas['products.workflow-version-published'];

describe('productsWorkflowEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the workflow event the products context records', () => {
    expect(Object.keys(productsWorkflowEventSchemas)).toEqual(['products.workflow-version-published']);
  });

  it.each([
    ['the first version, coming from nothing', { productId: PRODUCT, workflowId: WORKFLOW, from: null, to: 1 }],
    ['a later version, coming from the one before', { productId: PRODUCT, workflowId: WORKFLOW, from: 3, to: 4 }],
  ])('accepts %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(true);
  });

  it.each([
    ['a key it does not declare (transitions carry status ids and team ids: they are not the audit trail)', { productId: PRODUCT, workflowId: WORKFLOW, from: null, to: 1, transitions: [] }],
    ['version zero', { productId: PRODUCT, workflowId: WORKFLOW, from: null, to: 0 }],
    ['a fractional version', { productId: PRODUCT, workflowId: WORKFLOW, from: 1, to: 1.5 }],
    ['a missing origin (null says "first", absent says nothing)', { productId: PRODUCT, workflowId: WORKFLOW, to: 2 }],
    ['a workflow id that is not a UUID', { productId: PRODUCT, workflowId: 'v2', from: 1, to: 2 }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});
