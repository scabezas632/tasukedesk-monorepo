import { describe, expect, it, vi } from 'vitest';
import { createClient, TasukeApiError } from '../index.js';

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff]);
const fileResponse = () =>
  new Response(pdf, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="a.pdf"`, 'content-length': String(pdf.length) } });
const problem = () =>
  new Response(JSON.stringify({ type: 'https://desk.example.com/problems/attachment-not-found', title: 'Attachment not found', status: 404, code: 'ATTACHMENT_NOT_FOUND' }), {
    status: 404,
    headers: { 'content-type': 'application/problem+json' },
  });

describe('attachments (ADR-0049)', () => {
  it('answers a download as a Blob with its exact bytes, never as text', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(fileResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    const blob = await client.attachmentsDownload('t1', 'a1');
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(pdf);
  });

  it('opens a download as the raw response, to stream it through (a BFF), with the token and the disposition', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(fileResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com/', auth: { type: 'bearer', getToken: () => 'agent-token' }, fetch });
    const response = await client.attachmentsOpen('ticket/1', 'att 1', { disposition: 'inline' }, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://desk.example.com/v1/tickets/ticket%2F1/attachments/att%201?disposition=inline');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer agent-token');
    expect(headers.get('x-forwarded-for')).toBe('203.0.113.9');
    expect(init?.method).toBe('GET');
  });

  it('turns a refusal into a TasukeApiError, as any other call', async () => {
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch: () => Promise.resolve(problem()) });
    await expect(client.attachmentsOpen('t1', 'a1')).rejects.toMatchObject({ status: 404, code: 'ATTACHMENT_NOT_FOUND' });
    await expect(client.attachmentsOpen('t1', 'a1')).rejects.toBeInstanceOf(TasukeApiError);
  });

  it('refuses a dot segment as an id before any request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    await expect(client.attachmentsOpen('..', 'a1')).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });
});
