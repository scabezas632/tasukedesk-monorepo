import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addStatusRequestSchema, renameStatusRequestSchema, setDefaultNewStatusRequestSchema, statusCatalogSchema, statusCreatedSchema, statusSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const aStatus = { id: ID, name: 'Nuevo', category: 'NEW', archived: false, syncRole: null };

describe('statusCatalogSchema (what a PRODUCT_ADMIN reads of the statuses of a product)', () => {
  const catalog = { productId: PRODUCT, defaultNewStatusId: ID, statuses: [aStatus, { ...aStatus, id: PRODUCT, name: 'Reabierto', category: 'OPEN', syncRole: 'REOPEN' }] };

  it('accepts the statuses with their fixed category, whether they are archived and the sync role they hold', () => {
    expect(statusCatalogSchema.parse(catalog)).toEqual(catalog);
    expect(statusSchema.parse({ ...aStatus, archived: true })).toEqual({ ...aStatus, archived: true });
  });

  // A response schema is an allowlist (golden rule 7): bookkeeping never leaves, even if a use case handed it over by mistake.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(statusCatalogSchema.parse({ ...catalog, version: 3 }))).not.toContain('version');
  });

  // ADR-0125 §4: the fourth sync role.
  it('accepts a status that holds the INFORMATION_REQUESTED role', () => {
    expect(statusSchema.parse({ ...aStatus, category: 'OPEN', syncRole: 'INFORMATION_REQUESTED' }).syncRole).toBe('INFORMATION_REQUESTED');
  });

  it.each([
    ['a category outside the fixed set', { category: 'PENDING_TRIAGE' }],
    ['a sync role outside the fixed set', { syncRole: 'ANY' }],
    ['an id that is not a UUID', { id: 'status' }],
    ['no archived flag', { archived: undefined }],
  ])('refuses %s', (_, change) => {
    expect(statusSchema.safeParse({ ...aStatus, ...change }).success).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(statusSchema)?.id).toBe('Status');
    expect(z.globalRegistry.get(statusCatalogSchema)?.id).toBe('StatusCatalog');
    expect(z.globalRegistry.get(statusCreatedSchema)?.id).toBe('StatusCreated');
  });
});

describe('addStatusRequestSchema (POST /v1/products/:productId/statuses, ADR-0002, ADR-0027)', () => {
  const request = { name: 'Esperando proveedor', category: 'WAITING_CUSTOMER' };

  it('takes a name, trimmed and in one Unicode form as the domain keeps it, and a category of the fixed set', () => {
    expect(addStatusRequestSchema.parse(request)).toEqual(request);
    expect(addStatusRequestSchema.parse({ name: '  Revisión  ', category: 'OPEN' }).name).toBe('Revisión');
    expect(addStatusRequestSchema.parse({ name: 'Revisión', category: 'OPEN' }).name).toBe('Revisión');
  });

  // STRICT: the product is the path's, and the system fields (sync role, archived, default) are not the admin's to set when adding.
  it.each([
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a category outside the fixed set', { category: 'PENDING_TRIAGE' }],
    ['no category', { category: undefined }],
    ['a sync role in the body', { syncRole: 'REOPEN' }],
    ['an archived flag in the body', { archived: true }],
    ['a product in the body', { productId: PRODUCT }],
  ])('refuses %s', (_, change) => {
    expect(addStatusRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(addStatusRequestSchema)?.id).toBe('AddStatusRequest');
  });
});

describe('renameStatusRequestSchema (PUT /v1/products/:productId/statuses/:statusId/name) and setDefaultNewStatusRequestSchema', () => {
  it('rename takes a name and nothing else: the category and the sync role never change (golden rule 5)', () => {
    expect(renameStatusRequestSchema.parse({ name: '  Otro  ' })).toEqual({ name: 'Otro' });
    for (const bad of [{}, { name: ' ' }, { name: 'x'.repeat(101) }, { name: 'Otro', category: 'OPEN' }]) expect(renameStatusRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('the default takes the id of a status, in any letter case, and nothing else', () => {
    expect(setDefaultNewStatusRequestSchema.parse({ statusId: ID })).toEqual({ statusId: ID });
    expect(setDefaultNewStatusRequestSchema.parse({ statusId: ID.toUpperCase() }).statusId).toBe(ID.toUpperCase());
    for (const bad of [{}, { statusId: 'nuevo' }, { statusId: ID, productId: PRODUCT }]) expect(setDefaultNewStatusRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(renameStatusRequestSchema)?.id).toBe('RenameStatusRequest');
    expect(z.globalRegistry.get(setDefaultNewStatusRequestSchema)?.id).toBe('SetDefaultNewStatusRequest');
  });
});
