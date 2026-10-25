import type { ZendeskCatalog, ZendeskConnection, ZendeskImportRun, ZendeskImportSetup } from '@tasuke/sdk';

/** Fixtures of the Zendesk import (ADR-0079) for the specs of its screens: ids, numbers and codes only, as the API answers them. */
export const RUN_ID = '7a1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a21';
export const PRODUCT_ID = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
export const OTHER_PRODUCT_ID = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
export const TEAM_ID = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
export const STATUS_ID = '5f4f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';

export const aConnection = (overrides: Partial<ZendeskConnection> = {}): ZendeskConnection => ({
  subdomain: 'acme',
  email: 'admin@acme.test',
  requestsPerMinute: 200,
  connectedAt: '2026-10-23T10:00:00.000Z',
  lastTest: { at: '2026-10-23T10:00:00.000Z', outcome: 'OK' },
  ...overrides,
});

export const aSetup = (overrides: Partial<ZendeskImportSetup> = {}): ZendeskImportSetup => ({
  complete: true,
  finishedAt: null,
  mapping: { brands: { '360001': { productId: PRODUCT_ID, mailboxAddress: 'support@acme.test' } } },
  updatedAt: '2026-10-23T11:00:00.000Z',
  ...overrides,
});

export const aRun = (overrides: Partial<ZendeskImportRun> = {}): ZendeskImportRun => ({
  id: RUN_ID,
  state: 'RUNNING',
  phase: 'COLLECTING',
  dryRun: false,
  includeClosed: false,
  cancelRequested: false,
  failureReason: null,
  queuedAt: '2026-10-23T12:00:00.000Z',
  startedAt: '2026-10-23T12:00:01.000Z',
  finishedAt: null,
  lastProgressAt: '2026-10-23T12:00:05.000Z',
  start: { kind: 'START_TIME', startTime: '1970-01-01T00:00:00Z' },
  createdSince: null,
  startedBy: { kind: 'AGENT', agentId: '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b' },
  counters: { collected: 0, imported: 0, updated: 0, failed: 0, attachmentsSkipped: 0, sideConversations: 0, wouldImport: 0, wouldUpdate: 0, leftOut: {}, rejected: {}, skipped: {} },
  ...overrides,
});

export const CATALOG: ZendeskCatalog = {
  brands: [
    { id: '360001', name: 'Acme', active: true },
    { id: '360002', name: 'Acme Labs', active: true },
  ],
  groups: [{ id: '200', name: 'Tier 2', active: true }],
  customStatuses: [{ id: '300', name: 'Waiting on vendor', category: 'hold', active: true }],
};
