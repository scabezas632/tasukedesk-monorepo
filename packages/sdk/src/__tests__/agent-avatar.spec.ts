import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../index.js';

/** Bytes that are not valid UTF-8: read as text, they would not come back intact. */
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0xff, 0xfe, 0x00, 0x80, 0x57, 0x45, 0x42, 0x50]);

describe('the image of an agent (ADR-0102 §2.5)', () => {
  it('answers `agentAvatarsGet` as a Blob with its exact bytes, never as text', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response(webp, { status: 200, headers: { 'content-type': 'image/webp' } })));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    const blob = await client.agentAvatarsGet('a1', { size: '64', v: 3 });
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(webp);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://desk.example.com/v1/agents/a1/avatar?size=64&v=3');
  });

  it('keeps answering the other routes of an agent as before', async () => {
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch: () => Promise.resolve(new Response('{"id":"a1"}', { status: 200, headers: { 'content-type': 'application/json' } })) });
    await expect(client.agentsGet('a1')).resolves.toEqual({ id: 'a1' });
  });
});
