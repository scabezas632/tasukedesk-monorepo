import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../index.js';

/** Bytes that are not valid UTF-8: read as text, they would not come back intact. */
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0xff, 0xfe, 0x00, 0x80, 0x57, 0x45, 0x42, 0x50]);

function clientAnswering(body: Uint8Array<ArrayBuffer> | string, contentType: string) {
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': contentType } })));
  return { fetch, client: createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch }) };
}

describe('the images of an article (ADR-0170 §1)', () => {
  it('answers an image as a Blob with its exact bytes, never as text', async () => {
    const { client, fetch } = clientAnswering(webp, 'image/webp');
    const blob = await client.articleImagesRead('p1', 'i1');
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://desk.example.com/v1/knowledge/products/p1/images/i1');
  });

  it('answers a customer the image of an article they read as a Blob too, with or without the alias of a group (ADR-0170 §4)', async () => {
    const { client, fetch } = clientAnswering(webp, 'image/webp');
    for (const params of [{}, { aliasId: 'a1' }]) {
      const blob = await client.customerArticlesImage('i1', params);
      expect(blob).toBeInstanceOf(Blob);
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    }
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://desk.example.com/v1/me/article-images/i1', 'https://desk.example.com/v1/me/article-images/i1?aliasId=a1']);
  });

  it('keeps reading an upload as the JSON it answers', async () => {
    const { client } = clientAnswering('{"id":"i1","width":10,"height":20}', 'application/json');
    await expect(client.articleImagesUpload('p1', { file: new Blob([webp]) })).resolves.toEqual({ id: 'i1', width: 10, height: 20 });
  });
});
