import { describe, expect, it, vi } from 'vitest';
import { createWorkflowCanvasLayout } from '../useWorkflowCanvasLayout';

const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

type StoredEdge = { fromStatusId: string; toStatusId: string; shape: 'curved' | 'straight'; fromAnchor: string | null; toAnchor: string | null };
function fakeApi(nodes: Array<{ statusId: string; x: number; y: number }> = [], edges: StoredEdge[] = []) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const behavior = { put: (): Promise<unknown> => Promise.resolve(null) };
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    if (method === 'PUT') return behavior.put();
    return Promise.resolve({ productId: 'p', nodes, edges });
  });
  return { api, calls, behavior };
}

describe('the canvas layout of a product (ADR-0093)', () => {
  it('reads the stored positions through the BFF', async () => {
    const { api, calls } = fakeApi([{ statusId: 'new', x: 10, y: 20 }]);
    const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
    await layout.load();
    expect(calls).toEqual([{ url: '/api/products/p/workflow-canvas', method: 'GET' }]);
    expect(layout.state.status).toBe('ready');
    expect([...layout.state.positions]).toEqual([['new', { x: 10, y: 20 }]]);
  });

  it('keeps the error of a failed read', async () => {
    const api = vi.fn(() => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED')));
    const layout = createWorkflowCanvasLayout({ api, productId: 'p' });
    await layout.load();
    expect(layout.state.status).toBe('error');
  });

  it('places a node at once and saves only that node, rounded to whole units', async () => {
    const { api, calls } = fakeApi([{ statusId: 'new', x: 10, y: 20 }]);
    const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
    await layout.load();
    const saving = layout.place('prog', { x: 120.4, y: 39.6 });
    expect(layout.state.positions.get('prog')).toEqual({ x: 120, y: 40 });
    expect(await saving).toEqual({ ok: true });
    expect(calls.at(-1)).toEqual({ url: '/api/products/p/workflow-canvas/nodes/prog', method: 'PUT', body: { x: 120, y: 40 } });
    expect(layout.state.positions.get('new')).toEqual({ x: 10, y: 20 });
  });

  it('puts the node back where it was when the save is refused, and answers the code', async () => {
    const { api, behavior } = fakeApi([{ statusId: 'new', x: 10, y: 20 }]);
    behavior.put = () => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED'));
    const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
    await layout.load();
    expect(await layout.place('new', { x: 300, y: 300 })).toEqual({ ok: false, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(layout.state.positions.get('new')).toEqual({ x: 10, y: 20 });
    expect(await layout.place('prog', { x: 1, y: 1 })).toMatchObject({ ok: false });
    expect(layout.state.positions.has('prog')).toBe(false);
  });

  it('keeps a later move of the same node when an earlier save fails after it', async () => {
    const { api, behavior } = fakeApi();
    let fail: (reason: unknown) => void = () => undefined;
    behavior.put = () => new Promise((_, reject) => (fail = reject));
    const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
    await layout.load();
    const first = layout.place('new', { x: 1, y: 1 });
    const failFirst = fail;
    behavior.put = () => Promise.resolve(null);
    await layout.place('new', { x: 2, y: 2 });
    failFirst(refusal(500, 'UNKNOWN'));
    await first;
    expect(layout.state.positions.get('new')).toEqual({ x: 2, y: 2 });
  });

  it('ignores a read that answers after a newer one (reads are sequenced)', async () => {
    const answers: Array<(value: unknown) => void> = [];
    const api = vi.fn(() => new Promise((resolve) => answers.push(resolve)));
    const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
    const first = layout.load();
    const second = layout.load();
    answers[1]?.({ productId: 'p', nodes: [{ statusId: 'new', x: 2, y: 2 }] });
    await second;
    answers[0]?.({ productId: 'p', nodes: [{ statusId: 'new', x: 1, y: 1 }] });
    await first;
    expect(layout.state.positions.get('new')).toEqual({ x: 2, y: 2 });
    expect(layout.state.status).toBe('ready');
  });

  it('does not roll a fresh read back when a save started before it fails after it', async () => {
    let nodes = [{ statusId: 'new', x: 10, y: 20 }];
    let fail: (reason: unknown) => void = () => undefined;
    const api = vi.fn((_url: string, options?: { method?: string }) =>
      options?.method === 'PUT' ? new Promise((_, reject) => (fail = reject)) : Promise.resolve({ productId: 'p', nodes }),
    );
    const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
    await layout.load();
    const saving = layout.place('new', { x: 300, y: 300 });
    const failNew = fail;
    const placingOther = layout.place('prog', { x: 5, y: 5 });
    nodes = [{ statusId: 'new', x: 77, y: 88 }]; // another administrator moved it meanwhile; the canvas is opened again
    await layout.load();
    failNew(refusal(500, 'UNKNOWN'));
    fail(refusal(500, 'UNKNOWN'));
    expect(await saving).toMatchObject({ ok: false });
    expect(await placingOther).toMatchObject({ ok: false });
    expect(layout.state.positions.get('new')).toEqual({ x: 77, y: 88 });
    expect(layout.state.positions.has('prog')).toBe(false);
  });

  describe('the style of the arrows (ADR-0094)', () => {
    const straight = { shape: 'straight', fromAnchor: 'right-end', toAnchor: null } as const;

    it('reads the stored styles by pair of statuses', async () => {
      const { api } = fakeApi([], [{ fromStatusId: 'new', toStatusId: 'prog', ...straight }]);
      const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
      await layout.load();
      expect([...layout.state.styles]).toEqual([['new>prog', straight]]);
    });

    it('styles an arrow at once and saves only that arrow', async () => {
      const { api, calls } = fakeApi();
      const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
      await layout.load();
      const saving = layout.styleEdge('new', 'prog', straight);
      expect(layout.state.styles.get('new>prog')).toEqual(straight);
      expect(await saving).toEqual({ ok: true });
      expect(calls.at(-1)).toEqual({ url: '/api/products/p/workflow-canvas/edges/new/prog', method: 'PUT', body: straight });
    });

    it('puts the arrow back as it was when the save is refused, and answers the code', async () => {
      const { api, behavior } = fakeApi([], [{ fromStatusId: 'new', toStatusId: 'prog', ...straight }]);
      behavior.put = () => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED'));
      const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
      await layout.load();
      expect(await layout.styleEdge('new', 'prog', { shape: 'curved', fromAnchor: null, toAnchor: 'top-start' })).toEqual({ ok: false, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
      expect(layout.state.styles.get('new>prog')).toEqual(straight);
      expect(await layout.styleEdge('prog', 'new', straight)).toMatchObject({ ok: false });
      expect(layout.state.styles.has('prog>new')).toBe(false);
    });

    it('keeps a later style of the same arrow when an earlier save fails after it', async () => {
      const { api, behavior } = fakeApi();
      const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
      await layout.load();
      let fail: (reason: unknown) => void = () => undefined;
      behavior.put = () => new Promise((_, reject) => (fail = reject));
      const first = layout.styleEdge('new', 'prog', straight);
      behavior.put = () => Promise.resolve(null);
      await layout.styleEdge('new', 'prog', { shape: 'curved', fromAnchor: null, toAnchor: null });
      fail(refusal(500, 'INTERNAL'));
      await first;
      expect(layout.state.styles.get('new>prog')).toEqual({ shape: 'curved', fromAnchor: null, toAnchor: null });
    });
  });
});
