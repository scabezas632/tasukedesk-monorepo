import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../index.js';

/** Bytes that are not valid UTF-8: read as text, they would not come back intact. */
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0xff, 0xfe, 0x00, 0x80, 0x57, 0x45, 0x42, 0x50]);
const VIEW = '{"options":{},"organization":{},"resolved":{}}';

function clientAnswering(body: Uint8Array<ArrayBuffer> | string, contentType: string) {
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': contentType } })));
  return { fetch, client: createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch }) };
}

describe('the widget logos an admin previews (ADR-0107 §21)', () => {
  it('answers the product logo of a theme as a Blob with its exact bytes, never as text', async () => {
    const { client, fetch } = clientAnswering(webp, 'image/webp');
    const blob = await client.productWidgetLogosRead('p1', 'dark');
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://desk.example.com/v1/products/p1/widget-appearance/logos/dark');
  });

  it('answers the product group logo of a theme as a Blob with its exact bytes (ADR-0116 §5)', async () => {
    const { client, fetch } = clientAnswering(webp, 'image/webp');
    const blob = await client.productGroupWidgetLogosRead('g1', 'light');
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://desk.example.com/v1/product-groups/g1/widget-appearance/logos/light');
  });

  it('answers the organization logo of a theme as a Blob with its exact bytes', async () => {
    const { client } = clientAnswering(webp, 'image/webp');
    const blob = await client.organizationWidgetAppearanceReadLogo('light');
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
  });

  it('answers the logo of a brand as a Blob with its exact bytes (ADR-0163 §4)', async () => {
    const { client, fetch } = clientAnswering(webp, 'image/webp');
    for (const blob of [await client.productBrandReadLogo('p1', 'dark'), await client.organizationBrandReadLogo('light')]) {
      expect(blob).toBeInstanceOf(Blob);
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    }
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://desk.example.com/v1/products/p1/brand/logos/dark', 'https://desk.example.com/v1/installation/brand/logos/light']);
  });

  it('answers the logo of the public pages as a Blob with its exact bytes (ADR-0163 §5)', async () => {
    const { client, fetch } = clientAnswering(webp, 'image/webp');
    for (const blob of [await client.productPublicPagesReadLogo('p1', 'dark'), await client.organizationPublicPagesReadLogo('light')]) {
      expect(blob).toBeInstanceOf(Blob);
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    }
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://desk.example.com/v1/products/p1/public-pages/logos/dark', 'https://desk.example.com/v1/installation/public-pages/logos/light']);
  });

  it('keeps reading the upload and the removal of a logo as the JSON view they answer', async () => {
    const { client } = clientAnswering(VIEW, 'application/json');
    await expect(client.productWidgetLogosRemove('p1', 'light')).resolves.toEqual({ options: {}, organization: {}, resolved: {} });
    await expect(client.productsWidgetAppearance('p1')).resolves.toEqual({ options: {}, organization: {}, resolved: {} });
  });

  it('reads the answer of a logo upload (a PUT to the same address as the file read) as the JSON view, never as a Blob', async () => {
    const { client, fetch } = clientAnswering(VIEW, 'application/json');
    const file = new File([webp], 'logo', { type: 'image/webp' });
    await expect(client.productWidgetLogosUpload('p1', 'dark', { file })).resolves.toEqual({ options: {}, organization: {}, resolved: {} });
    expect(fetch.mock.calls[0]?.[1]?.method).toBe('PUT');
    await expect(client.organizationWidgetAppearanceUploadLogo('light', { file })).resolves.toEqual({ options: {}, organization: {}, resolved: {} });
  });
});
