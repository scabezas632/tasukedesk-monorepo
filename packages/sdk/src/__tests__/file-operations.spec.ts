import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../index.js';

/** Bytes that are not valid UTF-8: read as text, they would not come back intact. */
const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0xff, 0xfe, 0x00, 0x80, 0x57, 0x45, 0x42, 0x50]);

interface Operation {
  readonly operationId: string;
  readonly responses: Readonly<Record<string, { readonly content?: Readonly<Record<string, { readonly schema?: { readonly format?: string } }>> }>>;
}

const { paths } = JSON.parse(readFileSync(new URL('../../../../apps/api/openapi.json', import.meta.url), 'utf8')) as {
  readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>;
};

/** What the API declares as a file, and the ids its address asks for. */
const files = Object.entries(paths).flatMap(([path, operations]) =>
  Object.values(operations).flatMap(({ operationId, responses }) =>
    Object.values(responses).some(({ content }) => Object.values(content ?? {}).some(({ schema }) => schema?.format === 'binary'))
      ? [[operationId, path.match(/\{\w+\}/g)?.length ?? 0] as const]
      : [],
  ),
);

describe('the operations that answer a file', () => {
  it('knows them', () => expect(files.map(([operationId]) => operationId)).toContain('customerArticlesImage'));

  // `tasukeFetch` tells them by their address, so one that moves, or a new one, would be read as text and arrive broken.
  it.each(files)('gives the exact bytes of %s', async (operationId, ids) => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response(bytes, { status: 200, headers: { 'content-type': 'image/webp' } })));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    const file = await (client as unknown as Record<string, (...args: string[]) => Promise<Blob>>)[operationId]?.(...Array.from({ length: ids }, (_, index) => `id-${index}`));
    expect(file).toBeInstanceOf(Blob);
    expect(file && new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  });
});
