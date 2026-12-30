import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAppearance, readAppearance, resetAppearances, watchAppearance } from '../appearance.js';
import type { WidgetAppearance } from '../appearance.js';
import { anAppearance, paletteOf as colors } from '../../elements/__tests__/support.js';

const SOURCE = { apiUrl: 'https://desk.example.test', productKey: 'prod-1' } as const;
const STORAGE_KEY = 'tasuke.widget.appearance:https://desk.example.test|prod-1';

interface Call {
  readonly url: string;
  readonly headers: Headers;
}

/** A `fetch` that answers each call with the next of `answers` (the last one repeats), recording what was asked. */
function fetchAnswering(...answers: Array<Response | Error>) {
  const calls: Call[] = [];
  const queue = [...answers];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), headers: new Headers(init?.headers) });
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (answer === undefined || answer instanceof Error) return Promise.reject(answer ?? new Error('no answer'));
    return Promise.resolve(answer.clone());
  });
  vi.stubGlobal('fetch', fetch);
  return { calls, fetch };
}

const fresh = (appearance: WidgetAppearance, etag: string | null = '"v1"'): Response =>
  new Response(JSON.stringify(appearance), { status: 200, headers: { 'content-type': 'application/json', ...(etag === null ? {} : { etag }) } });
const notModified = (etag = '"v1"'): Response => new Response(null, { status: 304, headers: { etag } });
const refused = (): Response =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'x', status: 404, detail: 'x', instance: '/v1/widget/appearance', code: 'PRODUCT_NOT_FOUND' }), {
    status: 404,
    headers: { 'content-type': 'application/problem+json' },
  });

/** Waits until the watcher has heard `count` appearances, or the revalidation has settled. */
async function settled(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  resetAppearances();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the appearance of a product (ADR-0107 point 18)', () => {
  it('reads it with the product key alone, without asking the host for a token, and hands it to the watcher', async () => {
    const { calls } = fetchAnswering(fresh(anAppearance()));
    const seen: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    await settled();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://desk.example.test/v1/widget/appearance');
    expect(calls[0]?.headers.get('product-key')).toBe('prod-1');
    expect(calls[0]?.headers.has('authorization')).toBe(false);
    expect(calls[0]?.headers.has('if-none-match')).toBe(false);
    expect(seen).toEqual([anAppearance()]);
    expect(readAppearance(SOURCE)).toEqual(anAppearance());
  });

  it('keeps the last appearance and its ETag per product, and the next page applies it at once and revalidates with If-None-Match', async () => {
    fetchAnswering(fresh(anAppearance(), '"v1"'));
    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({ etag: '"v1"', appearance: anAppearance() });

    resetAppearances(); // a new page: nothing in memory
    expect(readAppearance(SOURCE)).toEqual(anAppearance()); // before any request: no flash of the defaults
    const { calls } = fetchAnswering(notModified('"v1"'));
    const seen: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    await settled();
    expect(calls[0]?.headers.get('if-none-match')).toBe('"v1"');
    expect(seen).toEqual([]); // a 304 keeps what was applied
    expect(readAppearance(SOURCE)).toEqual(anAppearance());
  });

  it('replaces the kept appearance when the product changed it', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ etag: '"v1"', appearance: anAppearance() }));
    const changed = anAppearance({ radius: 0, tasu: false });
    fetchAnswering(fresh(changed, '"v2"'));
    const seen: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    await settled();
    expect(seen).toEqual([changed]);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({ etag: '"v2"', appearance: changed });
  });

  it('keeps the cached copy when the read fails, and stays on the defaults when there is none', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ etag: '"v1"', appearance: anAppearance() }));
    fetchAnswering(new TypeError('offline'));
    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(readAppearance(SOURCE)).toEqual(anAppearance());

    resetAppearances();
    localStorage.clear();
    fetchAnswering(refused());
    const seen: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    await settled();
    expect(seen).toEqual([]);
    expect(readAppearance(SOURCE)).toBeUndefined();
  });

  it('reads once per product for every element of the page', async () => {
    const { calls } = fetchAnswering(fresh(anAppearance()));
    const one: WidgetAppearance[] = [];
    const two: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => one.push(appearance));
    watchAppearance(SOURCE, (appearance) => two.push(appearance));
    await settled();
    watchAppearance(SOURCE, () => undefined); // an element mounted later takes what is in memory
    await settled();
    expect(calls).toHaveLength(1);
    expect(one).toEqual([anAppearance()]);
    expect(two).toEqual([anAppearance()]);
  });

  // A failed read does not stick for the page: the next watcher (a later mount, an attribute change back to this product) reads again.
  it('reads again after a failed or unreadable read, and every watcher still there hears the answer', async () => {
    const unreadable = fresh({ ...anAppearance(), radius: 'big' } as unknown as WidgetAppearance);
    const { calls } = fetchAnswering(new TypeError('offline'), refused(), unreadable, fresh(anAppearance()));
    const first: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => first.push(appearance));
    await settled();
    watchAppearance(SOURCE, () => undefined);
    await settled();
    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(calls).toHaveLength(3);
    expect(readAppearance(SOURCE)).toBeUndefined();

    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(calls).toHaveLength(4);
    expect(first).toEqual([anAppearance()]); // the element that saw the failure is painted too
    watchAppearance(SOURCE, () => undefined); // an answer is kept for the page: no more reads
    await settled();
    expect(calls).toHaveLength(4);
  });

  it('keeps one read in flight per product, also while it is failing', async () => {
    const calls: string[] = [];
    let fail: () => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        calls.push(input instanceof Request ? input.url : input.toString());
        return new Promise<Response>((_, reject) => (fail = () => reject(new TypeError('offline'))));
      }),
    );
    watchAppearance(SOURCE, () => undefined);
    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(calls).toHaveLength(1);
    fail();
    await settled();
    watchAppearance(SOURCE, () => undefined);
    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(calls).toHaveLength(2);
  });

  it('stops telling a watcher that has left', async () => {
    fetchAnswering(fresh(anAppearance()));
    const seen: WidgetAppearance[] = [];
    const stop = watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    stop();
    await settled();
    expect(seen).toEqual([]);
  });

  it('keeps products apart', async () => {
    fetchAnswering(fresh(anAppearance()));
    watchAppearance(SOURCE, () => undefined);
    await settled();
    expect(readAppearance({ ...SOURCE, productKey: 'prod-2' })).toBeUndefined();
    expect(readAppearance({ ...SOURCE, apiUrl: 'https://other.example.test' })).toBeUndefined();
  });

  it('works without storage: a browser that refuses it still gets the appearance of this page', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'QuotaExceededError');
    });
    fetchAnswering(fresh(anAppearance()));
    const seen: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    await settled();
    expect(seen).toEqual([anAppearance()]);
  });

  it('ignores a kept copy it cannot read, and an answer that is not an appearance', async () => {
    localStorage.setItem(STORAGE_KEY, '{not json');
    expect(readAppearance(SOURCE)).toBeUndefined();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ etag: '"v1"', appearance: { ...anAppearance(), radius: 'big' } }));
    expect(readAppearance(SOURCE)).toBeUndefined();

    const { calls } = fetchAnswering(fresh({ ...anAppearance(), colors: { light: colors('red; background: url(x)'), dark: colors('#000000') } }));
    const seen: WidgetAppearance[] = [];
    watchAppearance(SOURCE, (appearance) => seen.push(appearance));
    await settled();
    expect(calls[0]?.headers.has('if-none-match')).toBe(false); // the unreadable copy sent no ETag
    expect(seen).toEqual([]);
  });
});

describe('parseAppearance', () => {
  it('accepts a resolved appearance and drops what it does not know', () => {
    expect(parseAppearance({ ...anAppearance(), extra: 1 })).toEqual(anAppearance());
  });

  it.each([
    ['a colour that is not six hex digits', { colors: { light: colors('#fff'), dark: colors('#000000') } }],
    ['a radius out of 0–24', { radius: 25 }],
    ['a radius that is not a number', { radius: '10px' }],
    ['an unknown theme', { theme: 'sepia' }],
    ['an unknown variant', { variant: 'bubbles' }],
    ['an unknown font', { font: 'comic' }],
    ['a tasu that is not a yes or no', { tasu: 'no' }],
    ['a logo that is not an http(s) address', { logo: { light: 'javascript:alert(1)', dark: null } }],
    ['a logo that is not an address', { logo: { light: 'logo.png', dark: null } }],
  ])('refuses %s', (_, overrides) => {
    expect(parseAppearance({ ...anAppearance(), ...overrides })).toBeUndefined();
  });

  it('takes the highlight of the brand with what is written on it, and leaves both out when either is missing or is not a colour (ADR-0182 §1)', () => {
    const light = (highlight: object) => parseAppearance({ ...anAppearance(), colors: { ...anAppearance().colors, light: { ...colors('#0f766e'), ...highlight } } });
    const chosen = { highlight: '#ffc53d', highlightInk: '#111827' };
    expect(light(chosen)?.colors.light).toEqual({ ...colors('#0f766e'), ...chosen });
    for (const bad of [{ highlight: '#ffc53d' }, { highlightInk: '#111827' }, { ...chosen, highlight: 'red; background: url(x)' }, { ...chosen, highlightInk: null }]) expect(light(bad)).toEqual(anAppearance());
  });

  it('takes the category of Tasu, one it has never heard of included, and leaves out what cannot be part of an address (ADR-0185 §4)', () => {
    for (const tasuCategory of ['general', 'construction', 'real-estate']) expect(parseAppearance({ ...anAppearance(), tasuCategory })?.tasuCategory).toBe(tasuCategory);
    for (const tasuCategory of ['../logos', 'a/b', 'Construction', '', 'x'.repeat(41), null, 4]) expect(parseAppearance({ ...anAppearance(), tasuCategory })).toEqual(anAppearance());
  });

  it('accepts absolute https logos', () => {
    const logo = { light: 'https://desk.example.test/v1/widget/logos/p/abc', dark: null };
    expect(parseAppearance(anAppearance({ logo }))?.logo).toEqual(logo);
  });
});

describe('the product name (ADR-0107 point 21: the text of the logo)', () => {
  it('keeps the product name the read answers', () => {
    expect(parseAppearance({ ...anAppearance(), productName: 'Obralia' })?.productName).toBe('Obralia');
  });

  it.each([
    ['absent', {}],
    ['not a text', { productName: 42 }],
    ['blank', { productName: '   ' }],
  ])('leaves it out when it is %s, and keeps the rest of the appearance', (_, extra) => {
    const parsed = parseAppearance({ ...anAppearance(), ...extra });
    expect(parsed).toEqual(anAppearance());
    expect(parsed !== undefined && 'productName' in parsed).toBe(false);
  });

  it('keeps a name of 100 characters and drops one of 101, as the API caps it', () => {
    expect(parseAppearance({ ...anAppearance(), productName: 'a'.repeat(100) })?.productName).toBe('a'.repeat(100));
    const parsed = parseAppearance({ ...anAppearance(), productName: 'a'.repeat(101) });
    expect(parsed).toEqual(anAppearance());
  });

  it('counts characters as code points, so an emoji counts once, as the API does', () => {
    const hundred = `${'a'.repeat(98)}🚀🚀`; // 100 code points, 102 UTF-16 code units
    expect(parseAppearance({ ...anAppearance(), productName: hundred })?.productName).toBe(hundred);
    const parsed = parseAppearance({ ...anAppearance(), productName: `${hundred}a` });
    expect(parsed).toEqual(anAppearance());
  });

  it('keeps it in the copy for the next page', async () => {
    fetchAnswering(fresh({ ...anAppearance(), productName: 'Obralia' }));
    watchAppearance(SOURCE, () => undefined);
    await settled();
    resetAppearances();
    expect(readAppearance(SOURCE)?.productName).toBe('Obralia');
  });

  it('reads a product group\'s appearance with its group-key alone, and keeps it apart from a product with the same key (ADR-0116 §5)', async () => {
    const { calls } = fetchAnswering(fresh(anAppearance({ productName: 'Grupo Obras' })));
    const seen: WidgetAppearance[] = [];
    watchAppearance({ apiUrl: 'https://desk.example.test', groupKey: 'prod-1' }, (appearance) => seen.push(appearance));
    await settled();
    expect([calls[0]?.headers.get('group-key'), calls[0]?.headers.has('product-key')]).toEqual(['prod-1', false]);
    expect(seen.map((appearance) => appearance.productName)).toEqual(['Grupo Obras']);
    expect(readAppearance(SOURCE)).toBeUndefined();
    expect(localStorage.getItem('tasuke.widget.appearance:https://desk.example.test|group:prod-1')).not.toBeNull();
  });
});
