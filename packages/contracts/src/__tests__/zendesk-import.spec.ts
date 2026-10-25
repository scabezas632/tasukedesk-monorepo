import { describe, expect, it } from 'vitest';
import { connectZendeskRequestSchema, saveZendeskImportSetupRequestSchema, startZendeskImportRunRequestSchema, zendeskImportItemListQuerySchema, zendeskImportItemSchema, zendeskImportRunSchema, zendeskCatalogSchema, zendeskConnectionStatusSchema, zendeskImportSetupStatusSchema, zendeskImportTargetsSchema, zendeskMappingSchema } from '../index.js';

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

  // P5 review: what an organization administrator maps to, without a role in any product (ADR-0038 keeps the product reads to its members).
  it('lists the targets of the mapping: products with their connected mailboxes, teams and statuses, by id, name and category only', () => {
    const product = {
      id: '0192f0a0-0000-7000-8000-000000000001',
      name: 'iBuilder',
      prefix: 'IBU',
      mailboxes: [{ address: 'support@acme.example' }],
      teams: [{ id: '0192f0a0-0000-7000-8000-000000000002', name: 'Help desk' }],
      statuses: [{ id: '0192f0a0-0000-7000-8000-000000000003', name: 'Waiting on vendor', category: 'ON_HOLD' }],
    };
    expect(zendeskImportTargetsSchema.parse({ products: [product] })).toEqual({ products: [product] });
    expect(zendeskImportTargetsSchema.safeParse({ products: [{ ...product, statuses: [{ ...product.statuses[0], category: 'hold' }] }] }).success).toBe(false);
    expect(zendeskImportTargetsSchema.safeParse({ products: [{ ...product, teams: [{ ...product.teams[0], memberIds: [] }] }] }).success).toBe(false);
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

  describe('the runs and their items (ADR-0079 §4-5)', () => {
    const run = {
      id: '0192f0a0-0000-7000-8000-0000000000a9',
      state: 'RUNNING',
      phase: 'IMPORTING',
      dryRun: false,
      includeClosed: false,
      start: { kind: 'CURSOR' },
      createdSince: null,
      startedBy: { kind: 'AGENT', agentId: '0192f0a0-0000-7000-8000-0000000000e1' },
      cancelRequested: false,
      queuedAt: '2026-10-23T12:00:00.000Z',
      startedAt: '2026-10-23T12:00:01.000Z',
      finishedAt: null,
      lastProgressAt: '2026-10-23T12:00:02.000Z',
      failureReason: null,
      counters: { collected: 3, imported: 1, updated: 0, skipped: {}, rejected: { invalid_ticket: 1 }, leftOut: {}, failed: 0, wouldImport: 0, wouldUpdate: 0, attachmentsSkipped: 1, sideConversations: 0 },
    };

    it('starts a preview or an import, closed tickets optional, and refuses a misspelt option', () => {
      expect(startZendeskImportRunRequestSchema.parse({ dryRun: true })).toEqual({ dryRun: true });
      expect(startZendeskImportRunRequestSchema.safeParse({ dryRun: false, includeClosd: true }).success).toBe(false);
    });

    it('takes an optional created-since cutoff as an ISO 8601 date-time, and refuses anything else', () => {
      expect(startZendeskImportRunRequestSchema.parse({ dryRun: false, createdSince: '2025-06-01T00:00:00.000Z' })).toEqual({ dryRun: false, createdSince: '2025-06-01T00:00:00.000Z' });
      expect(startZendeskImportRunRequestSchema.parse({ dryRun: false, createdSince: '2025-06-01T00:00:00-03:00' }).createdSince).toBe('2025-06-01T00:00:00-03:00');
      for (const createdSince of ['2025-06-01', 'yesterday', 1748736000000, null]) expect(startZendeskImportRunRequestSchema.safeParse({ dryRun: false, createdSince }).success).toBe(false);
    });

    it('answers the created-since cutoff of a run, or null without one', () => {
      expect(zendeskImportRunSchema.parse({ ...run, createdSince: '2025-06-01T00:00:00.000Z' }).createdSince).toBe('2025-06-01T00:00:00.000Z');
      expect(zendeskImportRunSchema.safeParse({ ...run, createdSince: undefined }).success).toBe(false);
    });

    it('answers a run without its cursor, and refuses one that carries it or a provider message', () => {
      expect(zendeskImportRunSchema.parse(run)).toEqual(run);
      expect(zendeskImportRunSchema.safeParse({ ...run, start: { kind: 'CURSOR', cursor: 'c-1' } }).success).toBe(false);
      expect(zendeskImportRunSchema.safeParse({ ...run, state: 'FAILED', failureReason: '401 Unauthorized' }).success).toBe(false);
    });

    it('answers an item with the names of its skipped files only, and takes filters of a closed outcome and a reason code', () => {
      const item = { zendeskId: '101', outcome: 'imported', number: 'IBU-1', comments: 2, attachmentsSkipped: [{ commentId: '5', fileName: 'invoice.png', reason: 'too_large' }] };
      expect(zendeskImportItemSchema.parse(item)).toEqual(item);
      expect(zendeskImportItemSchema.safeParse({ ...item, subject: 'Wrong invoice' }).success).toBe(false);
      expect(zendeskImportItemListQuerySchema.parse({ limit: '10', outcome: 'left_out', reason: 'unmapped_brand' })).toEqual({ limit: 10, outcome: 'left_out', reason: 'unmapped_brand' });
      expect(zendeskImportItemListQuerySchema.safeParse({ outcome: 'lost' }).success).toBe(false);
      expect(zendeskImportItemListQuerySchema.safeParse({ reason: 'a@b.example' }).success).toBe(false);
    });
  });
});
