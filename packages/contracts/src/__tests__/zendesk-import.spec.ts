import { describe, expect, it } from 'vitest';
import { connectZendeskRequestSchema, saveZendeskImportSetupRequestSchema, zendeskCatalogSchema, zendeskConnectionStatusSchema, zendeskImportSetupStatusSchema, zendeskMappingSchema } from '../index.js';

const request = { subdomain: 'acme', email: 'admin@acme.example.com', apiToken: 'token-123' };

/** ADR-0079 §2-3: the connection of an organization's Zendesk account and its catalog, over HTTP. */
describe('the Zendesk import contracts', () => {
  it('takes a connection with or without a request budget', () => {
    expect(connectZendeskRequestSchema.parse(request)).toEqual(request);
    expect(connectZendeskRequestSchema.parse({ ...request, requestsPerMinute: 700 }).requestsPerMinute).toBe(700);
  });

  it.each([
    ['an unknown key', { ...request, mapping: {} }],
    ['an empty token', { ...request, apiToken: '' }],
    ['an address that is not one', { ...request, email: 'admin' }],
    ['no subdomain', { ...request, subdomain: ' ' }],
    ['a budget above every plan', { ...request, requestsPerMinute: 2501 }],
    ['a budget of zero', { ...request, requestsPerMinute: 0 }],
  ])('refuses %s', (_, body) => {
    expect(connectZendeskRequestSchema.safeParse(body).success).toBe(false);
  });

  it('answers the connection without a token, or null', () => {
    const connection = { subdomain: 'acme', email: 'admin@acme.example.com', requestsPerMinute: 200, connectedAt: '2026-10-23T12:00:00.000Z', lastTest: { at: '2026-10-23T12:00:00.000Z', outcome: 'OK' } };
    expect(zendeskConnectionStatusSchema.parse({ connection })).toEqual({ connection });
    expect(zendeskConnectionStatusSchema.parse({ connection: null })).toEqual({ connection: null });
    expect(zendeskConnectionStatusSchema.safeParse({ connection: { ...connection, apiToken: 'token-123' } }).success).toBe(false);
    expect(zendeskConnectionStatusSchema.safeParse({ connection: { ...connection, lastTest: { at: connection.connectedAt, outcome: '401 Unauthorized' } } }).success).toBe(false);
  });

  it('lists the catalog with Zendesk ids as digits', () => {
    const catalog = { brands: [{ id: '360001', name: 'Acme', active: true }], groups: [{ id: '2', name: 'Tier 2' }], customStatuses: [{ id: '9', name: 'Waiting on vendor', active: false, category: 'hold' }] };
    expect(zendeskCatalogSchema.parse(catalog)).toEqual(catalog);
    expect(zendeskCatalogSchema.safeParse({ ...catalog, brands: [{ id: 'acme', name: 'Acme' }] }).success).toBe(false);
  });

  describe('the mapping, in the format of the command\'s file (ADR-0079 §3)', () => {
    const PRODUCT = '0192f0a0-0000-7000-8000-000000000001';
    const mapping = { brands: { '3601': { productId: PRODUCT, mailboxAddress: 'support@acme.example' } }, groups: { '3701': PRODUCT }, customStatuses: { '3801': PRODUCT }, priorities: { urgent: 'HIGH' } };

    it('takes the command\'s file whole, and one with brands only', () => {
      expect(zendeskMappingSchema.parse(mapping)).toEqual(mapping);
      expect(zendeskMappingSchema.parse({ brands: {} })).toEqual({ brands: {} });
      expect(saveZendeskImportSetupRequestSchema.parse({ mapping })).toEqual({ mapping });
    });

    it.each([
      ['a misspelt section', { ...mapping, group: {} }, 'unrecognized_keys'],
      ['a brand key that is not digits', { brands: { acme: mapping.brands['3601'] } }, 'invalid_key'],
      ['a product that is not an id', { brands: { '1': { productId: 'acme', mailboxAddress: 'support@acme.example' } } }, 'invalid_format'],
      ['a mailbox that is not an address', { brands: { '1': { productId: PRODUCT, mailboxAddress: 'support' } } }, 'invalid_format'],
      ['an unknown priority', { brands: {}, priorities: { critical: 'HIGH' } }, 'unrecognized_keys'],
    ])('refuses %s', (_, body, code) => {
      const parsed = zendeskMappingSchema.safeParse(body);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((issue) => issue.code)).toContain(code);
    });

    it('answers the setup or null, and nothing beyond its allowlist', () => {
      const setup = { mapping, updatedAt: '2026-10-23T12:00:00.000Z', finishedAt: null, complete: true };
      expect(zendeskImportSetupStatusSchema.parse({ setup })).toEqual({ setup });
      expect(zendeskImportSetupStatusSchema.parse({ setup: null })).toEqual({ setup: null });
      expect(zendeskImportSetupStatusSchema.safeParse({ setup: { ...setup, apiToken: 'x' } }).success).toBe(false);
    });
  });
});
