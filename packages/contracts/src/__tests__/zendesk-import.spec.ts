import { describe, expect, it } from 'vitest';
import { connectZendeskRequestSchema, zendeskCatalogSchema, zendeskConnectionStatusSchema } from '../index.js';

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
});
