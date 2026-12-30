import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the product «Widget» page (ADR-0107 §17, §21) as a browser meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE
 * of a request, ask the API through the SDK as the agent and forward the answer or the Problem Details; who may change what, and the contrast warnings, are the API's.
 */
const api = await startFakeApi();
afterAll(() => api.close());

await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  }),
});

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const UPSTREAM = `/v1/products/${PRODUCT}/widget-appearance`;
const ROUTE = `/api/products/${PRODUCT}/widget-appearance`;
const COLORS = { accent: '#1e3a8a', accentInk: '#ffffff', ink: '#111827', surface: '#ffffff', edge: '#868991', headerBackground: '#1e3a8a', headerInk: '#ffffff' };
const VIEW = {
  options: { radius: 4 },
  organization: {},
  resolved: { colors: { light: COLORS, dark: COLORS }, radius: 4, font: 'brand', variant: 'case', tasu: true, seal: true, theme: 'light', logo: { light: null, dark: null } },
  contrastWarnings: [],
};
/** A few bytes that are not valid UTF-8, so a body decoded as text would not come back intact. */
const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 0xff, 0xfe, 0x00, 0x80, 0x57, 0x45, 0x42, 0x50]);

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const widgetCalls = () => api.calls.filter((call) => call.path.startsWith(UPSTREAM));

/** A multipart upload as the page sends it: one part named `file`. */
function upload(theme: string, parts: ReadonlyArray<{ readonly name: string; readonly filename?: string; readonly bytes: Uint8Array }>): Promise<Response> {
  const form = new FormData();
  for (const part of parts) {
    if (part.filename === undefined) form.append(part.name, new TextDecoder().decode(part.bytes));
    else form.append(part.name, new Blob([new Uint8Array(part.bytes)], { type: 'image/png' }), part.filename);
  }
  return send(jar, `${ROUTE}/logos/${theme}`, { method: 'PUT', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form });
}

describe('the widget appearance of a product', () => {
  it('reads the view from the API as the agent, and returns it as it is', async () => {
    api.stub('GET', UPSTREAM, { status: 200, body: VIEW });
    const response = await send(jar, ROUTE);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(VIEW);
    expect(callTo('GET', UPSTREAM)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the options on and answers the new view', async () => {
    api.stub('PUT', UPSTREAM, { status: 200, body: VIEW });
    const body = { radius: 4, theme: 'auto', colors: { dark: { accent: '#A5B4FC' } } };
    const response = await mutate(jar, 'PUT', ROUTE, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(VIEW);
    expect(callTo('PUT', UPSTREAM)?.body).toEqual(body);
  });

  it('answers a save below the recommended contrast with the view and its warnings, which the page puts beside each colour (ADR-0119)', async () => {
    const contrastWarnings = [{ theme: 'light', pair: 'accent/surface', ratio: 1, required: 4.5, field: 'colors.light.accent', suggestion: '#1e3a8a' }];
    api.stub('PUT', UPSTREAM, { status: 200, body: { ...VIEW, contrastWarnings } });
    const saved = await mutate(jar, 'PUT', ROUTE, { colors: { light: { accent: '#ffffff' } } });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ ...VIEW, contrastWarnings });
  });

  it('forwards the pointers of a validation refusal', async () => {
    const errors = [{ pointer: '#/colors/light/edge', detail: 'Invalid', code: 'invalid_format' }];
    api.stub('PUT', UPSTREAM, { status: 422, code: 'VALIDATION_FAILED', members: { errors } });
    expect(await (await mutate(jar, 'PUT', ROUTE, { radius: 2 })).json()).toMatchObject({ data: { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/colors/light/edge', code: 'invalid_format' }] } });
  });

  it('refuses options of the wrong shape, a logo among them, and a product that is no id, without asking the API', async () => {
    for (const body of [{ radius: 30 }, { colors: { light: { ink: 'red' } } }, { logo: { light: 'abc' } }, { font: null }, []]) {
      expect((await mutate(jar, 'PUT', ROUTE, body)).status).toBe(422);
    }
    expect((await send(jar, '/api/products/not-an-id/widget-appearance')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the logos of a product widget', () => {
  it('passes one file on as the multipart part `file` for the theme, and answers the new view', async () => {
    api.stub('PUT', `${UPSTREAM}/logos/dark`, { status: 200, body: VIEW });
    const response = await upload('dark', [{ name: 'file', filename: 'logo.png', bytes: WEBP }]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(VIEW);
    const call = callTo('PUT', `${UPSTREAM}/logos/dark`);
    expect(call?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(String(call?.body)).toContain('name="file"');
  });

  it('keeps the bytes and the type of the file when it wraps it again for the API', async () => {
    api.stub('PUT', `${UPSTREAM}/logos/light`, { status: 200, body: VIEW });
    // ASCII bytes: the stand-in records a multipart body as text, so the forwarded file can be found in it whole.
    const bytes = new TextEncoder().encode('PNG-BYTES-0123456789-intact');
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'image/webp' }), 'logo.webp');
    const response = await send(jar, `${ROUTE}/logos/light`, { method: 'PUT', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form });
    expect(response.status).toBe(200);
    const forwarded = String(callTo('PUT', `${UPSTREAM}/logos/light`)?.body);
    expect(forwarded).toMatch(/Content-Type: image\/webp\r\n\r\nPNG-BYTES-0123456789-intact\r\n/);
  });

  it('refuses a theme it does not know, no file, more than one part, and a file over 256 KB, without asking the API', async () => {
    expect((await upload('auto', [{ name: 'file', filename: 'a.png', bytes: WEBP }])).status).toBe(422);
    expect((await upload('light', [{ name: 'other', filename: 'a.png', bytes: WEBP }])).status).toBe(422);
    expect((await upload('light', [{ name: 'file', filename: 'a.png', bytes: WEBP }, { name: 'extra', bytes: new Uint8Array([1]) }])).status).toBe(422);
    const huge = await upload('light', [{ name: 'file', filename: 'a.png', bytes: new Uint8Array(300 * 1024) }]);
    expect(huge.status).toBe(413);
    expect(await huge.json()).toMatchObject({ data: { code: 'WIDGET_LOGO_TOO_LARGE' } });
    const justOver = await upload('light', [{ name: 'file', filename: 'a.png', bytes: new Uint8Array(256 * 1024 + 1) }]);
    expect(justOver.status).toBe(413);
    expect(widgetCalls()).toHaveLength(0);
  });

  it('refuses an upload that does not say its length (a chunked body) before reading it, without asking the API', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(WEBP)], { type: 'image/png' }), 'logo.png');
    const encoded = new Response(form);
    const response = await send(jar, `${ROUTE}/logos/light`, {
      method: 'PUT',
      headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': encoded.headers.get('content-type') ?? '' },
      body: encoded.body,
      duplex: 'half',
    } as RequestInit);
    expect(response.status).toBe(411);
    expect(await response.json()).toMatchObject({ data: { code: 'LENGTH_REQUIRED' } });
    expect(widgetCalls()).toHaveLength(0);
  });

  it('forwards the API refusal of an image with its code', async () => {
    api.stub('PUT', `${UPSTREAM}/logos/light`, { status: 415, code: 'UNSUPPORTED_WIDGET_LOGO_TYPE' });
    const response = await upload('light', [{ name: 'file', filename: 'a.svg', bytes: WEBP }]);
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ data: { code: 'UNSUPPORTED_WIDGET_LOGO_TYPE' } });
  });

  it('removes the logo of a theme through the API and answers the new view', async () => {
    api.stub('DELETE', `${UPSTREAM}/logos/light`, { status: 200, body: VIEW });
    const response = await mutate(jar, 'DELETE', `${ROUTE}/logos/light`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(VIEW);
    expect(callTo('DELETE', `${UPSTREAM}/logos/light`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('streams a logo with its bytes intact, as an image that cannot run, is never sniffed and is never kept', async () => {
    api.stub('GET', `${UPSTREAM}/logos/dark`, { status: 200, body: WEBP, contentType: 'image/webp' });
    const response = await send(jar, `${ROUTE}/logos/dark`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(WEBP);
  });

  it('answers 502 instead of passing on an answer of the API that is no file', async () => {
    api.stub('GET', `${UPSTREAM}/logos/light`, { status: 204 });
    const response = await send(jar, `${ROUTE}/logos/light`);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ data: { code: 'UNKNOWN' } });
  });

  it('forwards a missing logo as the API answers it', async () => {
    api.stub('GET', `${UPSTREAM}/logos/light`, { status: 404, code: 'WIDGET_LOGO_NOT_FOUND' });
    const response = await send(jar, `${ROUTE}/logos/light`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'WIDGET_LOGO_NOT_FOUND' } });
  });
});

/** ADR-0107 §22: the organization's own appearance, which every product inherits. Its view has no level above it: `{ options, resolved }`. */
const ORG_UPSTREAM = '/v1/installation/widget-appearance';
const ORG_ROUTE = '/api/installation/widget-appearance';
const ORG_VIEW = { options: VIEW.options, resolved: VIEW.resolved, contrastWarnings: [], productContrastWarnings: [] };
const orgCalls = () => api.calls.filter((call) => call.path.startsWith(ORG_UPSTREAM));

function orgUpload(theme: string, bytes: Uint8Array, filename = 'logo.png'): Promise<Response> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), filename);
  return send(jar, `${ORG_ROUTE}/logos/${theme}`, { method: 'PUT', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form });
}

describe('the widget appearance of the organization', () => {
  it('reads the view from the API as the agent, and returns it as it is', async () => {
    api.stub('GET', ORG_UPSTREAM, { status: 200, body: ORG_VIEW });
    const response = await send(jar, ORG_ROUTE);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ORG_VIEW);
    expect(callTo('GET', ORG_UPSTREAM)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the options on and answers the new view', async () => {
    api.stub('PUT', ORG_UPSTREAM, { status: 200, body: ORG_VIEW });
    const body = { radius: 6, colors: { dark: { accent: '#C4B5FD' } } };
    const response = await mutate(jar, 'PUT', ORG_ROUTE, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ORG_VIEW);
    expect(callTo('PUT', ORG_UPSTREAM)?.body).toEqual(body);
  });

  it('answers a save that leaves inheriting products below the recommended contrast with the view, those products listed (ADR-0119)', async () => {
    const productContrastWarnings = [{ productId: PRODUCT, productName: 'Billing', contrastWarnings: [{ theme: 'dark', pair: 'accent/surface', ratio: 3.68, required: 4.5, field: 'colors.dark.accent', suggestion: '#a5b0e6' }] }];
    api.stub('PUT', ORG_UPSTREAM, { status: 200, body: { ...ORG_VIEW, productContrastWarnings } });
    const saved = await mutate(jar, 'PUT', ORG_ROUTE, { colors: { dark: { accent: '#7c88c8' } } });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ ...ORG_VIEW, productContrastWarnings });
  });

  it('refuses options of the wrong shape, a logo among them, without asking the API', async () => {
    for (const body of [{ radius: 30 }, { colors: { dark: { ink: 'red' } } }, { logo: { light: 'abc' } }, []]) {
      expect((await mutate(jar, 'PUT', ORG_ROUTE, body)).status).toBe(422);
    }
    expect(orgCalls()).toHaveLength(0);
  });
});

describe('the logos of the organization widget', () => {
  it('passes one file on as the multipart part `file` for the theme, and answers the new view', async () => {
    api.stub('PUT', `${ORG_UPSTREAM}/logos/light`, { status: 200, body: ORG_VIEW });
    const response = await orgUpload('light', WEBP);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ORG_VIEW);
    expect(callTo('PUT', `${ORG_UPSTREAM}/logos/light`)?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
  });

  it('refuses a theme it does not know, a file over 256 KB and a body that does not say its length, without asking the API', async () => {
    expect((await orgUpload('auto', WEBP)).status).toBe(422);
    const huge = await orgUpload('light', new Uint8Array(256 * 1024 + 1));
    expect(huge.status).toBe(413);
    expect(await huge.json()).toMatchObject({ data: { code: 'WIDGET_LOGO_TOO_LARGE' } });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(WEBP)], { type: 'image/png' }), 'logo.png');
    const encoded = new Response(form);
    const chunked = await send(jar, `${ORG_ROUTE}/logos/light`, {
      method: 'PUT',
      headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': encoded.headers.get('content-type') ?? '' },
      body: encoded.body,
      duplex: 'half',
    } as RequestInit);
    expect(chunked.status).toBe(411);
    expect(orgCalls()).toHaveLength(0);
  });

  it('removes the logo of a theme through the API and answers the new view', async () => {
    api.stub('DELETE', `${ORG_UPSTREAM}/logos/dark`, { status: 200, body: ORG_VIEW });
    const response = await mutate(jar, 'DELETE', `${ORG_ROUTE}/logos/dark`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ORG_VIEW);
  });

  it('streams a logo as an image that cannot run, is never sniffed and is never kept, and answers 502 for an answer that is no file', async () => {
    api.stub('GET', `${ORG_UPSTREAM}/logos/light`, { status: 200, body: WEBP, contentType: 'image/webp' });
    const response = await send(jar, `${ORG_ROUTE}/logos/light`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(WEBP);

    api.stub('GET', `${ORG_UPSTREAM}/logos/dark`, { status: 204 });
    expect((await send(jar, `${ORG_ROUTE}/logos/dark`)).status).toBe(502);
  });
});

/** ADR-0163 §4: the brand, with the routes of the «Marca» pages of a product and of the organization. */
describe.each([
  ['a product', `/v1/products/${PRODUCT}/brand`, `/api/products/${PRODUCT}/brand`],
  ['the organization', '/v1/installation/brand', '/api/installation/brand'],
])('the brand of %s', (_, upstream, route) => {
  const BRAND_VIEW = { options: { radius: 4 }, resolved: { colors: VIEW.resolved.colors, radius: 4, logo: VIEW.resolved.logo }, contrastWarnings: [] };

  it('reads and saves it as the agent, and answers the view of the API as it is', async () => {
    api.stub('GET', upstream, { status: 200, body: BRAND_VIEW });
    api.stub('PUT', upstream, { status: 200, body: BRAND_VIEW });
    expect(await (await send(jar, route)).json()).toEqual(BRAND_VIEW);
    const body = { radius: 4, colors: { dark: { accent: '#A5B4FC', highlight: '#FFC53D' } }, tasuCategory: 'construction' };
    expect(await (await mutate(jar, 'PUT', route, body)).json()).toEqual(BRAND_VIEW);
    expect(callTo('PUT', upstream)?.body).toEqual(body);
    expect(callTo('PUT', upstream)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses what belongs to a surface, and a logo in the options, without asking the API', async () => {
    for (const body of [{ theme: 'dark' }, { font: 'host' }, { logo: { light: 'abc' } }, { radius: 30 }, { tasuCategory: 'space' }]) expect((await mutate(jar, 'PUT', route, body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('uploads, streams and removes its logos', async () => {
    api.stub('PUT', `${upstream}/logos/dark`, { status: 200, body: BRAND_VIEW });
    api.stub('GET', `${upstream}/logos/dark`, { status: 200, body: WEBP, contentType: 'image/webp' });
    api.stub('DELETE', `${upstream}/logos/dark`, { status: 200, body: BRAND_VIEW });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(WEBP)], { type: 'image/png' }), 'logo.png');
    expect((await send(jar, `${route}/logos/dark`, { method: 'PUT', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form })).status).toBe(200);
    const image = await send(jar, `${route}/logos/dark`);
    expect([image.headers.get('content-security-policy'), image.headers.get('cache-control')]).toEqual(["default-src 'none'; sandbox", 'private, no-store']);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(WEBP);
    expect((await mutate(jar, 'DELETE', `${route}/logos/dark`)).status).toBe(200);
  });
});

/** ADR-0163 §4, §5: the public pages, with the routes of the «Páginas públicas» pages of a product and of the organization. */
describe.each([
  ['a product', `/v1/products/${PRODUCT}/public-pages`, `/api/products/${PRODUCT}/public-pages`],
  ['the organization', '/v1/installation/public-pages', '/api/installation/public-pages'],
])('the public pages of %s', (_, upstream, route) => {
  const PAGES_VIEW = { options: { radius: 4 }, resolved: { colors: VIEW.resolved.colors, radius: 4, logo: VIEW.resolved.logo }, contrastWarnings: [] };

  it('reads and saves it as the agent, and answers the view of the API as it is', async () => {
    api.stub('GET', upstream, { status: 200, body: PAGES_VIEW });
    api.stub('PUT', upstream, { status: 200, body: PAGES_VIEW });
    expect(await (await send(jar, route)).json()).toEqual(PAGES_VIEW);
    const body = { radius: 4, theme: 'auto', header: 'logo', background: 'brand', rating: 'numbers', colors: { dark: { accent: '#A5B4FC' } }, texts: { es: { surveyQuestion: '¿Qué tal?', footer: 'Escríbenos.' }, en: { formTitle: 'Your details' } } };
    expect(await (await mutate(jar, 'PUT', route, body)).json()).toEqual(PAGES_VIEW);
    expect(callTo('PUT', upstream)?.body).toEqual(body);
    expect(callTo('PUT', upstream)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses what the pages do not have, a value or a text the API would refuse, and a logo in the options, without asking the API', async () => {
    const bodies = [{ font: 'host' }, { tasu: true }, { logo: { light: 'abc' } }, { radius: 30 }, { header: 'none' }, { background: '#ffffff' }, { rating: 'stars' }, { texts: { fr: { footer: 'Bonjour' } } }];
    const texts = [{ title: 'x' }, { footer: ' ' }, { footer: null }, { surveyQuestion: 'x'.repeat(121) }, { formIntro: 'x'.repeat(301) }];
    for (const body of [...bodies, ...texts.map((es) => ({ texts: { es } }))]) expect((await mutate(jar, 'PUT', route, body)).status, JSON.stringify(body)).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('uploads, streams and removes its logos', async () => {
    api.stub('PUT', `${upstream}/logos/dark`, { status: 200, body: PAGES_VIEW });
    api.stub('GET', `${upstream}/logos/dark`, { status: 200, body: WEBP, contentType: 'image/webp' });
    api.stub('DELETE', `${upstream}/logos/dark`, { status: 200, body: PAGES_VIEW });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(WEBP)], { type: 'image/png' }), 'logo.png');
    expect((await send(jar, `${route}/logos/dark`, { method: 'PUT', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form })).status).toBe(200);
    const image = await send(jar, `${route}/logos/dark`);
    expect([image.headers.get('content-security-policy'), image.headers.get('cache-control')]).toEqual(["default-src 'none'; sandbox", 'private, no-store']);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(WEBP);
    expect((await mutate(jar, 'DELETE', `${route}/logos/dark`)).status).toBe(200);
  });
});
