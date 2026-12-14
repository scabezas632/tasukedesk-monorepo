import { describe, expect, it, vi } from 'vitest';
import type { WorkflowVersion, WorkflowVersionSummary } from '@tasuke/sdk';
import { edgeOf } from '../workflow-editor';
import { createWorkflowStore } from '../workflow-store';

const PRODUCT = 'p1';
const transition = (from: string, to: string, extra: Partial<WorkflowVersion['transitions'][number]> = {}): WorkflowVersion['transitions'][number] => ({
  fromStatusId: from,
  toStatusId: to,
  conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] },
  validators: [],
  ...extra,
});
const version = (number: number, transitions: WorkflowVersion['transitions']): WorkflowVersion => ({ id: `w${String(number)}`, productId: PRODUCT, number, publishedAt: `2026-10-0${String(number)}T10:00:00Z`, transitions });
const summary = (v: WorkflowVersion): WorkflowVersionSummary => ({ id: v.id, productId: PRODUCT, number: v.number, publishedAt: v.publishedAt, transitionCount: v.transitions.length });
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

/** The BFF as the store sees it: the versions published so far, and what publishing answers. */
function fakeApi(published: WorkflowVersion[]) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  let publishing: (body: { basedOnVersion: number }) => unknown = (body) => {
    const next = version(body.basedOnVersion + 1, (calls.at(-1)?.body as { transitions: never[] }).transitions);
    published.unshift(next);
    return { number: next.number };
  };
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    if (method === 'POST') return Promise.resolve().then(() => publishing(options?.body as { basedOnVersion: number }));
    const one = /workflow-versions\/(\d+)$/.exec(url);
    if (one?.[1] !== undefined) return Promise.resolve(published.find((v) => v.number === Number(one[1])));
    return Promise.resolve({ items: published.map(summary), nextCursor: null });
  });
  return { api: api as never, calls, onPublish: (handler: typeof publishing) => void (publishing = handler) };
}

const v1 = version(1, [transition('new', 'prog'), transition('prog', 'done', { validators: ['NO_OPEN_ESCALATIONS'] })]);

describe('opening the workflow of a product', () => {
  it('reads the versions and the newest one, and starts a draft that is that version', async () => {
    const { api, calls } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    expect(store.state.status).toBe('idle');
    await store.load();
    expect(store.state.status).toBe('ready');
    expect(calls.map((c) => c.url)).toEqual([`/api/products/${PRODUCT}/workflow-versions?limit=50`, `/api/products/${PRODUCT}/workflow-versions/1`]);
    expect(store.state.currentNumber).toBe(1);
    expect(store.state.basedOn).toBe(1);
    expect(store.state.draft).toEqual(store.state.base);
    expect(store.state.draft).toHaveLength(2);
    expect(store.changes.value).toEqual([]);
  });

  it('says why it could not, and can be asked again: a second load against an API that now answers clears the error and reaches ready', async () => {
    const { api: working } = fakeApi([v1]);
    let failing = true;
    const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => (failing ? Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED')) : (working as (u: string, o?: unknown) => Promise<unknown>)(url, options)));
    const store = createWorkflowStore({ api: api as never, productId: PRODUCT });
    await store.load();
    expect(store.state.status).toBe('error');
    expect(store.state.error).toMatchObject({ statusCode: 403 });
    failing = false;
    const loading = store.load();
    expect(store.state.status).toBe('loading');
    expect(store.state.error).toBeUndefined();
    await loading;
    expect(store.state.status).toBe('ready');
    expect(store.state.draft).toHaveLength(2);
  });

  it('does not keep a failed read of a version: reading it again asks the API again', async () => {
    let answers = [() => Promise.reject(refusal(500, 'INTERNAL')), () => Promise.resolve(v1)];
    const api = vi.fn(() => (answers.shift() ?? (() => Promise.resolve(v1)))());
    const store = createWorkflowStore({ api: api as never, productId: PRODUCT });
    await expect(store.readVersion(1)).rejects.toMatchObject({ statusCode: 500 });
    expect((await store.readVersion(1)).number).toBe(1);
    expect(api).toHaveBeenCalledTimes(2);
    answers = [];
    await store.readVersion(1);
    expect(api).toHaveBeenCalledTimes(2); // and a success is kept
  });

  it('reads the next page of versions on request and keeps the newest first', async () => {
    const v2 = version(2, v1.transitions);
    const api = vi.fn((url: string) => {
      if (url.includes('cursor=2')) return Promise.resolve({ items: [summary(v1)], nextCursor: null });
      if (/workflow-versions\/2$/.test(url)) return Promise.resolve(v2);
      return Promise.resolve({ items: [summary(v2)], nextCursor: '2' });
    });
    const store = createWorkflowStore({ api: api as never, productId: PRODUCT });
    await store.load();
    expect(store.state.nextCursor).toBe('2');
    await store.loadMore();
    expect(store.state.versions.map((v) => v.number)).toEqual([2, 1]);
    expect(store.state.nextCursor).toBeNull();
  });

  it('drops a page that was asked for before a publish replaced the list, so the cursor and the rows stay those of the new first page', async () => {
    const v2 = version(2, v1.transitions);
    const v3 = version(3, v1.transitions);
    let late: (page: unknown) => void = () => undefined;
    const api = vi.fn((url: string, options?: { method?: string }) => {
      if (options?.method === 'POST') return Promise.resolve({ number: 3 });
      if (url.includes('cursor=')) return new Promise((resolve) => (late = resolve));
      if (/workflow-versions\/\d+$/.test(url)) return Promise.resolve(url.endsWith('/3') ? v3 : v2);
      return Promise.resolve(api.mock.calls.some(([u]) => u === `/api/products/${PRODUCT}/workflow-versions` ) ? { items: [summary(v3), summary(v2)], nextCursor: 'new' } : { items: [summary(v2)], nextCursor: 'old' });
    });
    const store = createWorkflowStore({ api: api as never, productId: PRODUCT });
    await store.load();
    const more = store.loadMore(); // asks for the page after cursor "old"
    await store.publish(); // the list is read again: 3, 2 with cursor "new"
    late({ items: [summary(v1)], nextCursor: null });
    await more;
    expect(store.state.versions.map((v) => v.number)).toEqual([3, 2]);
    expect(store.state.nextCursor).toBe('new');
    expect(store.state.loadingMore).toBe(false);
  });

  it('reads any version once: asking again for it does not ask the API again', async () => {
    const { api, calls } = fakeApi([version(2, v1.transitions), v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    const before = calls.length;
    expect((await store.readVersion(1)).number).toBe(1);
    expect((await store.readVersion(1)).number).toBe(1);
    expect(calls.length).toBe(before + 1);
  });
});

describe('editing the draft', () => {
  it('adds, changes and removes edges, counts what differs from the version it started from, and can go back to it', async () => {
    const { api } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
    store.setEdge(edgeOf({ fromStatusId: 'new', toStatusId: 'prog', assigneeOnly: true }));
    store.dropEdge('prog', 'done');
    expect(store.changes.value.map((c) => c.kind).sort()).toEqual(['added', 'changed', 'removed']);
    store.reset();
    expect(store.changes.value).toEqual([]);
    expect(store.state.draft).toEqual(store.state.base);
  });
});

describe('publishing', () => {
  it('sends the complete graph with the version it was edited from, then reads the new version as the one to edit', async () => {
    const { api, calls } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', teamIds: ['t1'] }));
    const outcome = await store.publish();
    expect(outcome).toEqual({ ok: true, number: 2 });
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toBe(`/api/products/${PRODUCT}/workflow-versions`);
    expect(post?.body).toMatchObject({ basedOnVersion: 1 });
    expect((post?.body as { transitions: unknown[] }).transitions).toHaveLength(3);
    expect(store.state.basedOn).toBe(2);
    expect(store.state.currentNumber).toBe(2);
    expect(store.state.versions.map((v) => v.number)).toEqual([2, 1]);
    expect(store.changes.value).toEqual([]);
    expect(store.state.publishing).toBe(false);
  });

  // ADR-0142 §3: publishing alone never changes a ticket nor asks for a pass; the screen offers it after the store says the version is published.
  it('does not touch the tickets: publishing makes no call to the passes of tickets', async () => {
    const { api, calls } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', teamIds: [] }));
    await store.publish();
    expect(calls.filter((c) => c.url.includes('ticket-migrations'))).toEqual([]);
  });

  it('does not send twice while the first is on its way', async () => {
    const { api, calls, onPublish } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    let finish: (value: unknown) => void = () => undefined;
    onPublish(() => new Promise((resolve) => (finish = resolve)));
    const first = store.publish();
    expect(await store.publish()).toEqual({ ok: false, code: 'BUSY' });
    finish({ number: 2 });
    await first;
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('keeps the draft and says the code when the API refuses a rule of the workflow', async () => {
    const { api, onPublish } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
    onPublish(() => Promise.reject(refusal(422, 'REOPEN_STATUS_NOT_REFERENCED')));
    expect(await store.publish()).toEqual({ ok: false, code: 'REOPEN_STATUS_NOT_REFERENCED' });
    expect(store.state.failure).toBe('REOPEN_STATUS_NOT_REFERENCED');
    expect(store.state.conflict).toBeUndefined();
    expect(store.changes.value).toHaveLength(1);
    store.setEdge(edgeOf({ fromStatusId: 'wait', toStatusId: 'prog' }));
    expect(store.state.failure).toBeUndefined(); // the next edit starts clean
  });
});

describe('publishing that goes wrong', () => {
  it('refuses to publish before a version was read', async () => {
    const { api, calls } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    expect(await store.publish()).toEqual({ ok: false, code: 'UNKNOWN' });
    expect(calls).toEqual([]);
  });

  it('still says the version is published when only the refresh of the list failed', async () => {
    const { api, calls } = fakeApi([v1]);
    const store = createWorkflowStore({ api: ((url: string, options?: { method?: string }) => (options?.method === undefined && url.endsWith('?limit=50') && calls.some((c) => c.method === 'POST') ? Promise.reject(refusal(500, 'INTERNAL')) : (api as (u: string, o?: unknown) => unknown)(url, options))) as never, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
    expect(await store.publish()).toEqual({ ok: true, number: 2 });
    expect(store.state.currentNumber).toBe(2);
    expect(store.state.basedOn).toBe(2);
    expect(store.state.versions.map((v) => v.number)).toEqual([1]); // the list catches up with the next reading
    expect(store.state.publishing).toBe(false);
  });

  it('reports the conflict even when their version cannot be read, keeping the draft and no conflict view', async () => {
    const { api, onPublish } = fakeApi([v1]);
    let posted = false;
    const store = createWorkflowStore({ api: ((url: string, options?: { method?: string }) => (posted && options?.method === undefined ? Promise.reject(refusal(500, 'INTERNAL')) : (api as (u: string, o?: unknown) => unknown)(url, options))) as never, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
    onPublish(() => {
      posted = true;
      return Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION'));
    });
    expect(await store.publish()).toEqual({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    expect(store.state.failure).toBe('CONCURRENT_MODIFICATION');
    expect(store.state.conflict).toBeUndefined();
    expect(store.changes.value).toHaveLength(1);
    expect(store.state.publishing).toBe(false);
  });

  it('keeps nothing of a network failure but the code, and can publish again', async () => {
    const { api, onPublish } = fakeApi([v1]);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
    onPublish(() => Promise.reject(new Error('offline')));
    expect((await store.publish()).ok).toBe(false);
    expect(store.state.publishing).toBe(false);
    onPublish((body) => ({ number: body.basedOnVersion + 1 }));
    expect(await store.publish()).toEqual({ ok: true, number: 2 });
  });
});

describe('when someone else published first', () => {
  async function conflicted() {
    const published = [v1];
    const { api, onPublish, calls } = fakeApi(published);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'wait', toStatusId: 'prog' })); // my change
    // The other administrator publishes version 2, adding done>closed.
    const theirs = version(2, [...v1.transitions, transition('done', 'closed')]);
    published.unshift(theirs);
    onPublish(() => Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION')));
    const outcome = await store.publish();
    return { store, outcome, calls, onPublish, published };
  }

  it('reads their version and shows it next to the draft instead of losing either', async () => {
    const { store, outcome } = await conflicted();
    expect(outcome).toEqual({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    expect(store.state.conflict?.theirs.number).toBe(2);
    expect(store.state.currentNumber).toBe(2);
    expect(store.state.versions.map((v) => v.number)).toEqual([2, 1]);
    expect(store.state.basedOn).toBe(1); // the draft is still the one that started from version 1
    expect(store.state.draft.some((e) => e.fromStatusId === 'wait')).toBe(true);
  });

  it('rebases the draft onto their version: my edge and theirs are both there, and the next publish is based on theirs', async () => {
    const { store, onPublish, calls } = await conflicted();
    store.rebaseOntoTheirs();
    expect(store.state.conflict).toBeUndefined();
    expect(store.state.basedOn).toBe(2);
    expect(store.state.rebased).toMatchObject({ carried: 1, conflicts: [] });
    expect(store.state.draft.map((e) => `${e.fromStatusId}>${e.toStatusId}`).sort()).toEqual(['done>closed', 'new>prog', 'prog>done', 'wait>prog']);
    expect(store.changes.value.map((c) => c.kind)).toEqual(['added']); // against their version, only my edge is a change
    onPublish((body) => ({ number: body.basedOnVersion + 1 }));
    expect(await store.publish()).toEqual({ ok: true, number: 3 });
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toMatchObject({ basedOnVersion: 2 });
  });

  it('can drop the draft and start from their version', async () => {
    const { store } = await conflicted();
    store.startOverFromTheirs();
    expect(store.state.conflict).toBeUndefined();
    expect(store.state.basedOn).toBe(2);
    expect(store.changes.value).toEqual([]);
    expect(store.state.draft).toHaveLength(3);
  });

  it('forgets a rebase note when the draft is edited or reset', async () => {
    const { store } = await conflicted();
    store.rebaseOntoTheirs();
    expect(store.state.rebased).toBeDefined();
    store.setEdge(edgeOf({ fromStatusId: 'new', toStatusId: 'wait' }));
    expect(store.state.rebased).toBeUndefined();
  });
});

describe('reading the versions again without touching the draft (ADR-0142 §9)', () => {
  it('learns of a version someone else published, keeps the draft the administrator was editing, and hands the new current one to the pass of tickets', async () => {
    const published = [v1];
    const { api, calls } = fakeApi(published);
    const store = createWorkflowStore({ api, productId: PRODUCT });
    await store.load();
    store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', teamIds: [] }));
    const draft = [...store.state.draft];
    published.unshift(version(2, v1.transitions));
    await store.refreshVersions();
    expect(store.state.currentNumber).toBe(2);
    expect(store.state.versions.map((v) => v.number)).toEqual([2, 1]);
    expect(store.state.draft).toEqual(draft);
    expect(store.state.basedOn).toBe(1);
    expect(store.state.status).toBe('ready');
    await store.migration.refresh();
    expect(calls.map((c) => c.url)).toContain(`/api/products/${PRODUCT}/ticket-migrations/preview`);
  });
});

describe('the automation rules the draft would stop (ADR-0144 §5)', () => {
  async function drafted(answer: () => Promise<unknown>) {
    const { api, calls } = fakeApi([v1]);
    const asked: unknown[] = [];
    const store = createWorkflowStore({
      api: ((url: string, options?: { method?: string; body?: unknown }) => {
        if (!url.endsWith('/automation-check')) return (api as (url: string, options?: unknown) => Promise<unknown>)(url, options);
        asked.push([url, options]);
        return answer();
      }) as never,
      productId: PRODUCT,
    });
    await store.load();
    store.setEdge(edgeOf(transition('new', 'done', { validators: ['NO_OPEN_ESCALATIONS'] })));
    return { store, calls, asked };
  }

  it('sends the complete draft and answers the rules, publishing nothing', async () => {
    const items = [{ id: 'r1', name: 'Regla', statusIds: ['new'] }];
    const { store, calls, asked } = await drafted(() => Promise.resolve({ items }));
    expect(await store.checkAutomations()).toEqual({ ok: true, rules: items });
    expect(asked).toEqual([[`/api/products/${PRODUCT}/workflow-versions/automation-check`, { method: 'POST', body: { transitions: [...v1.transitions, transition('new', 'done', { validators: ['NO_OPEN_ESCALATIONS'] })] } }]]);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('says that it could not check, and leaves no failure in the draft', async () => {
    const { store } = await drafted(() => Promise.reject(refusal(503, 'UNAVAILABLE')));
    expect(await store.checkAutomations()).toEqual({ ok: false });
    expect(store.state.failure).toBeUndefined();
  });
});
