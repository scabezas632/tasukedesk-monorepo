import { describe, expect, it, vi } from 'vitest';
import { collectPages } from '../paging';

const pages = (...items: string[][]) => {
  const fetchPage = vi.fn((cursor?: string) => {
    const index = cursor === undefined ? 0 : Number(cursor);
    return Promise.resolve({ items: items[index] ?? [], nextCursor: index + 1 < items.length ? String(index + 1) : null });
  });
  return fetchPage;
};

describe('collectPages', () => {
  it('follows the cursor until the API says there is no more, in order', async () => {
    const fetchPage = pages(['a', 'b'], ['c'], ['d', 'e']);
    expect(await collectPages(fetchPage)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(fetchPage.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, '1', '2']);
  });

  it('reads one page when the first has no cursor', async () => {
    const fetchPage = pages(['a']);
    expect(await collectPages(fetchPage)).toEqual(['a']);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('fails at the page limit instead of returning half a list: a directory that does not end is not one that is served', async () => {
    const endless = vi.fn(() => Promise.resolve({ items: ['x'], nextCursor: 'again' }));
    await expect(collectPages(endless, { maxPages: 3 })).rejects.toThrow(/more than 3 pages/);
    expect(endless).toHaveBeenCalledTimes(3);
  });

  it('does not fail when the last page allowed is the last page there is', async () => {
    expect(await collectPages(pages(['a'], ['b'], ['c']), { maxPages: 3 })).toEqual(['a', 'b', 'c']);
  });

  it('lets a failure of a page fail the whole read: half a directory would show wrong names', async () => {
    const failing = vi.fn((cursor?: string) => (cursor === undefined ? Promise.resolve({ items: ['a'], nextCursor: '1' }) : Promise.reject(new Error('down'))));
    await expect(collectPages(failing)).rejects.toThrow('down');
  });
});
