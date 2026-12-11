import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketMigration, TicketMigrationPreview, WorkflowVersion } from '@tasuke/sdk';
import { createTicketMigrationStore } from '../ticket-migration-store';

const PRODUCT = 'p1';
const base = `/api/products/${PRODUCT}/ticket-migrations`;
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });
const version = (number: number): WorkflowVersion => ({ id: `w${String(number)}`, productId: PRODUCT, number, publishedAt: '2026-12-01T10:00:00Z', transitions: [] });
const preview = (extra: Partial<TicketMigrationPreview> = {}): TicketMigrationPreview => ({
  toVersion: 3,
  ticketCount: 12,
  statusesToMap: [{ statusId: 'old', category: 'OPEN', archived: true, ticketCount: 4 }],
  runningMigrationId: null,
  latestMigrationId: null,
  ...extra,
});
const pass = (extra: Partial<TicketMigration> = {}): TicketMigration => ({
  id: 'm1',
  productId: PRODUCT,
  toVersion: 3,
  state: 'RUNNING',
  ticketCount: 12,
  passedCount: 0,
  statusChangedCount: 0,
  refusedCount: 0,
  refused: [],
  requestedAt: '2026-12-11T10:00:00Z',
  finishedAt: null,
  ...extra,
});
const request = { toVersion: 3, statusMapping: [{ fromStatusId: 'old', toStatusId: 'prog' }] };

/** The BFF as the store sees it: what the preview and a pass answer now, and how starting answers. */
function setup() {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const answers = { preview: preview() as unknown, pass: pass() as unknown, start: { id: 'm1' } as unknown };
  const refreshVersions = vi.fn(() => Promise.resolve());
  const readVersion = vi.fn((number: number) => Promise.resolve(version(number)));
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    const answer = method === 'POST' ? answers.start : url === `${base}/preview` ? answers.preview : answers.pass;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(structuredClone(answer));
  });
  const store = createTicketMigrationStore({ api: api as never, productId: PRODUCT, readVersion, refreshVersions, intervalMs: 3000 });
  return { store, calls, answers, refreshVersions, readVersion };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('reading what is left to pass', () => {
  it('keeps the preview and no pass when no pass ever ran', async () => {
    const { store, calls } = setup();
    await store.refresh();
    expect(store.state.preview?.ticketCount).toBe(12);
    expect(store.state.pass).toBeUndefined();
    expect(calls.map((c) => c.url)).toEqual([`${base}/preview`]);
  });

  it('reads the running pass and polls it until it is no longer running, then reads the preview again', async () => {
    const { store, calls, answers } = setup();
    answers.preview = preview({ runningMigrationId: 'm1', latestMigrationId: 'm1' });
    await store.refresh();
    expect(store.state.pass?.state).toBe('RUNNING');
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls.filter((c) => c.url === `${base}/m1`)).toHaveLength(3); // the first read and two ticks
    answers.pass = pass({ state: 'COMPLETED', passedCount: 12, finishedAt: '2026-12-11T10:01:00Z' });
    answers.preview = preview({ ticketCount: 0, statusesToMap: [], latestMigrationId: 'm1' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.state.pass?.state).toBe('COMPLETED');
    expect(store.state.preview?.ticketCount).toBe(0);
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(calls).toHaveLength(reads); // it stopped
  });

  it('shows the last result when nothing runs', async () => {
    const { store, answers } = setup();
    answers.preview = preview({ latestMigrationId: 'm0' });
    answers.pass = pass({ id: 'm0', state: 'SUPERSEDED' });
    await store.refresh();
    expect(store.state.pass?.state).toBe('SUPERSEDED');
  });

  it('stops polling when it is stopped, even with a read on its way', async () => {
    const { store, calls, answers } = setup();
    answers.preview = preview({ runningMigrationId: 'm1' });
    await store.refresh();
    store.stop();
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(calls).toHaveLength(reads);
  });

  it('says nothing when the preview cannot be read (a member who is not an administrator)', async () => {
    const { store, answers } = setup();
    answers.preview = refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await expect(store.refresh()).resolves.toBeUndefined();
    expect(store.state.preview).toBeUndefined();
    expect(store.state.open).toBe(false);
  });
});

describe('offering the pass after publishing', () => {
  it('opens the dialog on the current version when tickets remain', async () => {
    const { store, readVersion } = setup();
    await store.offer();
    expect(store.state.open).toBe(true);
    expect(readVersion).toHaveBeenCalledWith(3);
    expect(store.state.version?.number).toBe(3);
  });

  it('does not open when no ticket remains', async () => {
    const { store, answers } = setup();
    answers.preview = preview({ ticketCount: 0, statusesToMap: [] });
    await store.offer();
    expect(store.state.open).toBe(false);
  });

  it('does not open while a pass runs', async () => {
    const { store, answers } = setup();
    answers.preview = preview({ runningMigrationId: 'm1' });
    await store.offer();
    expect(store.state.open).toBe(false);
    store.stop();
  });

  it('closes on dismiss and leaves the preview, so the versions list still offers the pass', async () => {
    const { store, calls } = setup();
    await store.offer();
    const reads = calls.length;
    store.dismiss();
    expect(store.state.open).toBe(false);
    expect(store.state.preview?.ticketCount).toBe(12);
    expect(calls).toHaveLength(reads);
  });

  it('opens again from the versions list', async () => {
    const { store } = setup();
    await store.refresh();
    await store.open();
    expect(store.state.open).toBe(true);
  });
});

describe('starting the pass', () => {
  it('posts the request, closes the dialog and shows the progress of the pass', async () => {
    const { store, calls, answers } = setup();
    await store.offer();
    answers.preview = preview({ runningMigrationId: 'm1', latestMigrationId: 'm1' });
    await store.start(request);
    expect(calls.find((c) => c.method === 'POST')).toEqual({ url: base, method: 'POST', body: request });
    expect(store.state.open).toBe(false);
    expect(store.state.pass?.id).toBe('m1');
    expect(store.state.pass?.state).toBe('RUNNING');
    store.stop();
  });

  it('does not send twice while the first is on its way', async () => {
    const { store, calls } = setup();
    await store.offer();
    await Promise.all([store.start(request), store.start(request)]);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    store.stop();
  });

  it.each(['STATUS_MAPPING_REQUIRED', 'INVALID_STATUS_MAPPING', 'INVALID_TICKET_MIGRATION'])('keeps the dialog open with the code %s', async (code) => {
    const { store, answers } = setup();
    await store.offer();
    answers.start = refusal(422, code);
    await store.start(request);
    expect(store.state.open).toBe(true);
    expect(store.state.error).toBe(code);
    expect(store.state.starting).toBe(false);
  });

  it('reads the versions and the preview again when the version is no longer the current one, and keeps the code', async () => {
    const { store, answers, refreshVersions, readVersion } = setup();
    await store.offer();
    answers.start = refusal(409, 'CONCURRENT_MODIFICATION');
    answers.preview = preview({ toVersion: 4 });
    await store.start(request);
    expect(refreshVersions).toHaveBeenCalledOnce();
    expect(store.state.preview?.toVersion).toBe(4);
    expect(readVersion).toHaveBeenLastCalledWith(4);
    expect(store.state.version?.number).toBe(4);
    expect(store.state.error).toBe('CONCURRENT_MODIFICATION');
  });

  it('reads the preview again when a pass is already running, which shows it', async () => {
    const { store, answers } = setup();
    await store.offer();
    answers.start = refusal(409, 'TICKET_MIGRATION_IN_PROGRESS');
    answers.preview = preview({ runningMigrationId: 'm1' });
    await store.start(request);
    expect(store.state.error).toBe('TICKET_MIGRATION_IN_PROGRESS');
    expect(store.state.pass?.id).toBe('m1');
    store.stop();
  });

  it('clears the code of a refusal when the dialog is dismissed', async () => {
    const { store, answers } = setup();
    await store.offer();
    answers.start = refusal(422, 'INVALID_STATUS_MAPPING');
    await store.start(request);
    store.dismiss();
    expect(store.state.error).toBeUndefined();
  });
});
