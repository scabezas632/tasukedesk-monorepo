import { describe, expect, it, vi } from 'vitest';
import { createClient, TasukeApiError, TasukeNetworkError } from '../index.js';
import type { PublicWidgetAppearance } from '../index.js';

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

const colors = { accent: '#1e3a8a', accentInk: '#ffffff', ink: '#111827', surface: '#ffffff', edge: '#868991', headerBackground: '#1e3a8a', headerInk: '#ffffff' };
const APPEARANCE: PublicWidgetAppearance = {
  colors: { light: colors, dark: colors },
  radius: 10,
  font: 'brand',
  variant: 'case',
  tasu: true,
  seal: true,
  theme: 'light',
  logo: { light: null, dark: null },
  tasuCategory: 'general',
  productName: 'Billing',
};
const ETAG = '"abc123"';

const fetchAnswering = (respond: () => Response): FetchMock => vi.fn<typeof fetch>(() => Promise.resolve(respond()));
const fresh = () => new Response(JSON.stringify(APPEARANCE), { status: 200, headers: { 'content-type': 'application/json', etag: ETAG } });
const headersOf = (fetchMock: FetchMock): Headers => new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers);
const urlOf = (fetchMock: FetchMock): string => {
  const input = fetchMock.mock.calls.at(-1)?.[0];
  return typeof input === 'string' ? input : input instanceof URL ? input.href : (input?.url ?? '');
};

// ADR-0107 §18: the widget paints its product's appearance before anyone signs in, so this call sends the product-key alone and revalidates by ETag.
describe('widgetAppearanceLoad (GET /v1/widget/appearance)', () => {
  const widget = (fetchMock: FetchMock, getToken = vi.fn(() => 'tok-1')) =>
    createClient({ baseUrl: 'https://desk.example.com/', auth: { type: 'bearer', getToken }, productKey: 'acme-widget', fetch: fetchMock });

  it('sends the client\'s product-key and no token, so it works before the customer signs in', async () => {
    const fetchMock = fetchAnswering(fresh);
    const getToken = vi.fn(() => 'tok-1');
    await widget(fetchMock, getToken).widgetAppearanceLoad();
    expect(urlOf(fetchMock)).toBe('https://desk.example.com/v1/widget/appearance');
    expect(fetchMock.mock.calls.at(-1)?.[1]?.method).toBe('GET');
    expect(headersOf(fetchMock).get('product-key')).toBe('acme-widget');
    expect(headersOf(fetchMock).has('authorization')).toBe(false);
    expect(getToken).not.toHaveBeenCalled();
  });

  it('answers the fresh appearance with its ETag', async () => {
    const result = await widget(fetchAnswering(fresh)).widgetAppearanceLoad();
    expect(result).toEqual({ status: 'modified', appearance: APPEARANCE, etag: ETAG });
  });

  it('sends the ETag it is given and answers a typed "not modified" on a 304', async () => {
    const fetchMock = fetchAnswering(() => new Response(null, { status: 304, headers: { etag: ETAG } }));
    const result = await widget(fetchMock).widgetAppearanceLoad({ etag: ETAG });
    expect(headersOf(fetchMock).get('if-none-match')).toBe(ETAG);
    expect(result).toEqual({ status: 'not-modified', etag: ETAG });
  });

  it('sends no If-None-Match when it holds no ETag', async () => {
    const fetchMock = fetchAnswering(fresh);
    await widget(fetchMock).widgetAppearanceLoad();
    expect(headersOf(fetchMock).has('if-none-match')).toBe(false);
  });

  it('works on a client without credentials, given the product-key for the call', async () => {
    const fetchMock = fetchAnswering(fresh);
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'none' }, fetch: fetchMock });
    expect((await client.widgetAppearanceLoad({ productKey: 'other-product' })).status).toBe('modified');
    expect(headersOf(fetchMock).get('product-key')).toBe('other-product');
  });

  it('refuses to call without any product-key, or with a blank one', async () => {
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'none' }, fetch: fetchAnswering(fresh) });
    await expect(client.widgetAppearanceLoad()).rejects.toThrow(TypeError);
    await expect(widget(fetchAnswering(fresh)).widgetAppearanceLoad({ productKey: '  ' })).rejects.toThrow(TypeError);
  });

  it('sends the client\'s group-key instead for a product group\'s widget (ADR-0116 §5), or the one given for the call', async () => {
    const fetchMock = fetchAnswering(fresh);
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, groupKey: 'acme-group', fetch: fetchMock });
    await client.widgetAppearanceLoad();
    expect([headersOf(fetchMock).get('group-key'), headersOf(fetchMock).has('product-key')]).toEqual(['acme-group', false]);
    await widget(fetchMock).widgetAppearanceLoad({ groupKey: 'other-group' });
    expect([headersOf(fetchMock).get('group-key'), headersOf(fetchMock).has('product-key')]).toEqual(['other-group', false]);
  });

  it('refuses a call that names both a product-key and a group-key', async () => {
    await expect(widget(fetchAnswering(fresh)).widgetAppearanceLoad({ productKey: 'p', groupKey: 'g' })).rejects.toThrow(TypeError);
  });

  it('turns a problem into a TasukeApiError, like every call', async () => {
    const problem = { type: 'https://errors.example.com/product-not-found', title: 'Product not found', status: 404, code: 'PRODUCT_NOT_FOUND', detail: 'Product for this product-key does not exist' };
    const fetchMock = fetchAnswering(() => new Response(JSON.stringify(problem), { status: 404, headers: { 'content-type': 'application/problem+json' } }));
    const error = await widget(fetchMock).widgetAppearanceLoad().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TasukeApiError);
    expect((error as TasukeApiError).code).toBe('PRODUCT_NOT_FOUND');
  });

  it('turns a failed fetch into a TasukeNetworkError, and lets a cancellation through as it is', async () => {
    const failing = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(widget(failing).widgetAppearanceLoad()).rejects.toBeInstanceOf(TasukeNetworkError);
    const abort = new DOMException('aborted', 'AbortError');
    const aborted = vi.fn<typeof fetch>(() => Promise.reject(abort));
    await expect(widget(aborted).widgetAppearanceLoad({}, { signal: AbortSignal.abort() })).rejects.toBe(abort);
  });

  it('turns a body that is not JSON into a TasukeNetworkError', async () => {
    const fetchMock = fetchAnswering(() => new Response('<html>', { status: 200, headers: { 'content-type': 'application/json', etag: ETAG } }));
    await expect(widget(fetchMock).widgetAppearanceLoad()).rejects.toBeInstanceOf(TasukeNetworkError);
  });
});
