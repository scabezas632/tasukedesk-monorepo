import { describe, expect, it, vi } from 'vitest';
import { createKeyedPagedList, createPagedList } from '../paged-list';

interface Item {
  readonly id: string;
}
const page = (ids: string[], nextCursor: string | null) => ({ items: ids.map((id) => ({ id })), nextCursor });
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

function setup(answers: Record<string, unknown>) {
  const api = vi.fn((url: string) => {
    const answer = answers[url];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  const list = createPagedList<Item>({ api: api as never, url: '/api/things', limit: 2 });
  return { list, api, answers };
}

describe('a list read page by page', () => {
  it('reads the first page with the limit and the filter, and keeps the cursor of the next', async () => {
    const { list, api } = setup({ '/api/things?limit=2&productId=p1': page(['a', 'b'], 'c2') });
    expect(list.state.status).toBe('idle');
    const loading = list.load({ productId: 'p1' });
    expect(list.state.status).toBe('loading');
    await loading;
    expect(api).toHaveBeenCalledWith('/api/things?limit=2&productId=p1');
    expect(list.state).toMatchObject({ status: 'ready', nextCursor: 'c2' });
    expect(list.state.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('asks for the next page with the same filter and appends it, once per row', async () => {
    const { list, api } = setup({
      '/api/things?limit=2': page(['a', 'b'], 'c2'),
      '/api/things?limit=2&cursor=c2': page(['b', 'c'], null),
    });
    await list.load();
    await list.loadMore();
    expect(api).toHaveBeenLastCalledWith('/api/things?limit=2&cursor=c2');
    expect(list.state.items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(list.state.nextCursor).toBeNull();
    await list.loadMore();
    expect(api).toHaveBeenCalledTimes(2); // nothing left to ask
  });

  it('does not ask for the same page twice at once', async () => {
    const { list, api } = setup({ '/api/things?limit=2': page(['a'], 'c2'), '/api/things?limit=2&cursor=c2': page(['b'], null) });
    await list.load();
    await Promise.all([list.loadMore(), list.loadMore()]);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('says why the first page could not be read, keeps nothing, and reads again on request', async () => {
    const { list, answers } = setup({ '/api/things?limit=2': refusal(403, 'INSUFFICIENT_ROLE') });
    await list.load();
    expect(list.state).toMatchObject({ status: 'error', items: [] });
    expect(list.state.error).toMatchObject({ statusCode: 403 });
    answers['/api/things?limit=2'] = page(['a'], null);
    await list.load();
    expect(list.state).toMatchObject({ status: 'ready', error: undefined });
  });

  it('keeps what was read and says why when a next page fails, and can try that page again', async () => {
    const { list, answers } = setup({ '/api/things?limit=2': page(['a'], 'c2'), '/api/things?limit=2&cursor=c2': refusal(500, 'INTERNAL') });
    await list.load();
    await list.loadMore();
    expect(list.state.items.map((i) => i.id)).toEqual(['a']);
    expect(list.state.loadMoreError).toMatchObject({ statusCode: 500 });
    expect(list.state.loadingMore).toBe(false);
    answers['/api/things?limit=2&cursor=c2'] = page(['b'], null);
    await list.loadMore();
    expect(list.state.loadMoreError).toBeUndefined();
    expect(list.state.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('drops a page that was asked for before the list was read again (a filter changed, an action refreshed it)', async () => {
    let late: (value: unknown) => void = () => undefined;
    const api = vi.fn((url: string) => {
      if (url.includes('cursor=')) return new Promise((resolve) => (late = resolve));
      return Promise.resolve(url.includes('productId=p2') ? page(['x'], null) : page(['a'], 'c2'));
    });
    const list = createPagedList<Item>({ api: api as never, url: '/api/things', limit: 2 });
    await list.load();
    const more = list.loadMore();
    await list.load({ productId: 'p2' });
    late(page(['old'], null));
    await more;
    expect(list.state.items.map((i) => i.id)).toEqual(['x']);
    expect(list.state.nextCursor).toBeNull();
    expect(list.state.loadingMore).toBe(false);
  });

  it('drops the answer of a first read that a newer one overtook', async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    const api = vi.fn(() => new Promise((resolve) => resolvers.push(resolve)));
    const list = createPagedList<Item>({ api: api as never, url: '/api/things', limit: 2 });
    const first = list.load({ productId: 'p1' });
    const second = list.load({ productId: 'p2' });
    resolvers[1]?.(page(['new'], null));
    await second;
    resolvers[0]?.(page(['old'], null));
    await first;
    expect(list.state.items.map((i) => i.id)).toEqual(['new']);
  });

  it('reloads with the filter it has, keeping the rows on screen until the new ones arrive', async () => {
    const { list, answers } = setup({ '/api/things?limit=2&productId=p1': page(['a'], null) });
    await list.load({ productId: 'p1' });
    answers['/api/things?limit=2&productId=p1'] = page(['a', 'z'], null);
    const reloading = list.reload();
    expect(list.state.items.map((i) => i.id)).toEqual(['a']);
    expect(list.state.status).toBe('ready');
    await reloading;
    expect(list.state.items.map((i) => i.id)).toEqual(['a', 'z']);
  });

  it('keeps the old rows and says nothing is wrong with them when a reload fails', async () => {
    const { list, answers } = setup({ '/api/things?limit=2': page(['a'], null) });
    await list.load();
    answers['/api/things?limit=2'] = refusal(500, 'INTERNAL');
    await list.reload();
    expect(list.state.items.map((i) => i.id)).toEqual(['a']);
    expect(list.state.status).toBe('ready');
    expect(list.state.stale).toBe(true);
  });
});

describe('a list read page by page whose rows are known by another key', () => {
  it('appends each row once by that key', async () => {
    const answers: Record<string, unknown> = {
      '/api/domains?limit=2': { items: [{ domain: 'a.test' }, { domain: 'b.test' }], nextCursor: 'c2' },
      '/api/domains?limit=2&cursor=c2': { items: [{ domain: 'b.test' }, { domain: 'c.test' }], nextCursor: null },
    };
    const api = vi.fn((url: string) => Promise.resolve(answers[url]));
    const list = createKeyedPagedList<{ readonly domain: string }>({ api: api as never, url: '/api/domains', limit: 2, keyOf: (row) => row.domain });
    await list.load();
    await list.loadMore();
    expect(list.state.items.map((row) => row.domain)).toEqual(['a.test', 'b.test', 'c.test']);
  });
});
