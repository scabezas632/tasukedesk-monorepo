import { describe, expect, it } from 'vitest';
import { companyTagAssignmentListSchema, companyTagsByProductSchema, companyTagsSchema, productsTagEventSchemas, setCompanyTagsRequestSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const COMPANY = '00000000-0000-7000-8000-0000000000c1';
const TAG = '00000000-0000-7000-8000-0000000000d1';
const tags = (n: number): string[] => Array.from({ length: n }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`);

describe('products.company-tags-changed (ADR-0091 §3, golden rule 7)', () => {
  const schema = productsTagEventSchemas['products.company-tags-changed'];

  it('carries the company, the product and the current set of tags, ids only', () => {
    expect(schema.parse({ companyId: COMPANY, productId: PRODUCT, tagIds: [TAG] })).toEqual({ companyId: COMPANY, productId: PRODUCT, tagIds: [TAG] });
    expect(schema.safeParse({ companyId: COMPANY, productId: PRODUCT, tagIds: [] }).success).toBe(true);
  });

  it('refuses a key it does not declare (a name could ride along), a tag that is not an id and more than 50 tags', () => {
    expect(schema.safeParse({ companyId: COMPANY, productId: PRODUCT, tagIds: [TAG], companyName: 'Acme' }).success).toBe(false);
    expect(schema.safeParse({ companyId: COMPANY, productId: PRODUCT, tagIds: ['Riesgo de churn'] }).success).toBe(false);
    expect(schema.safeParse({ companyId: COMPANY, productId: PRODUCT, tagIds: tags(51) }).success).toBe(false);
  });
});

describe('company tags over HTTP (ADR-0091 §3, §8)', () => {
  it('sets the whole set of tag ids, at most 50, strictly', () => {
    expect(setCompanyTagsRequestSchema.parse({ tagIds: [TAG] })).toEqual({ tagIds: [TAG] });
    expect(setCompanyTagsRequestSchema.safeParse({ tagIds: [] }).success).toBe(true);
    expect(setCompanyTagsRequestSchema.safeParse({ tagIds: tags(51) }).success).toBe(false);
    expect(setCompanyTagsRequestSchema.safeParse({ tagIds: ['churn'] }).success).toBe(false);
    expect(setCompanyTagsRequestSchema.safeParse({ tagIds: [TAG], productId: PRODUCT }).success).toBe(false);
    expect(setCompanyTagsRequestSchema.safeParse({}).success).toBe(false);
  });

  it('answers ids only, never a tag name', () => {
    expect(companyTagsSchema.parse({ tagIds: [TAG], names: ['Churn'] })).toEqual({ tagIds: [TAG] });
    expect(companyTagsByProductSchema.parse({ items: [{ productId: PRODUCT, productName: 'iBuilder', tagIds: [TAG] }] }).items).toHaveLength(1);
    expect(companyTagAssignmentListSchema.parse({ items: [{ companyId: COMPANY, companyName: 'Acme', tagIds: [TAG] }], nextCursor: null }).nextCursor).toBeNull();
  });
});
