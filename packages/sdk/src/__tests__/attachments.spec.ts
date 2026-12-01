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

  it.each([
    ['a PEM certificate', 'application/x-pem-file', '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n'],
    ['plain text', 'text/plain; charset=utf-8', 'ok'],
    ['an XML answer', 'application/xml', '<ok/>'],
    ['a body declared as bytes', 'application/octet-stream', 'raw'],
    ['an unusual vendor type', 'application/vnd.example+yaml', 'a: 1'],
  ])('keeps answering %s of any other operation as text, as before downloads existed', async (_, contentType, body) => {
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' }, fetch: () => Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': contentType } })) });
    await expect(client.healthLive()).resolves.toBe(body);
  });

  it('reads as a Blob the download only, not another route under the attachments of a ticket', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('{"id":"a1"}', { status: 201, headers: { 'content-type': 'application/json' } })));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    await expect(client.attachmentsUpload('t1', { file: new Blob(['x']) })).resolves.toEqual({ id: 'a1' });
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

  it('opens a file of an internal request as the raw response, under the dependency, every id encoded (ADR-0110 §5)', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(fileResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 'agent-token' }, fetch });
    const response = await client.internalRequestAttachmentsOpen('ticket/1', 'dep 1', 'att 1', { disposition: 'inline' });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://desk.example.com/v1/tickets/ticket%2F1/dependencies/dep%201/attachments/att%201?disposition=inline');
    const blob = await client.internalRequestsAttachment('t1', 'd1', 'a1');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(pdf);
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

describe('the images of a product signature (ADR-0087 §5)', () => {
  it('answers a download as a Blob with its exact bytes, never as text', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(fileResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    const blob = await client.signatureAttachmentsDownload('p1', 'f1', { disposition: 'inline' });
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(pdf);
  });

  it('keeps reading the list of the signature files as JSON', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('{"items":[]}', { status: 200, headers: { 'content-type': 'application/json' } })));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    await expect(client.signatureAttachmentsList('p1')).resolves.toEqual({ items: [] });
  });
});

describe('the own files of a quick reply (ADR-0080 §7)', () => {
  it('answers a download as a Blob with its exact bytes, never as text', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(fileResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    const blob = await client.cannedResponsesDownloadAttachment('r1', 'f1');
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(pdf);
  });

  it('keeps reading the other routes of a quick reply as JSON', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('{"items":[]}', { status: 200, headers: { 'content-type': 'application/json' } })));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    await expect(client.cannedResponsesHistory('r1')).resolves.toEqual({ items: [] });
  });

  it('opens a download as the raw response, to stream it through (a BFF), with the token and the disposition', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(fileResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com/', auth: { type: 'bearer', getToken: () => 'agent-token' }, fetch });
    const response = await client.cannedResponseAttachmentsOpen('reply/1', 'file 1', { disposition: 'inline' }, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://desk.example.com/v1/canned-responses/reply%2F1/attachments/file%201?disposition=inline');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer agent-token');
    expect(new Headers(init?.headers).get('x-forwarded-for')).toBe('203.0.113.9');
    expect(init?.method).toBe('GET');
  });

  it('turns a refusal into a TasukeApiError, and refuses a dot segment before any request', async () => {
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch: () => Promise.resolve(problem()) });
    await expect(client.cannedResponseAttachmentsOpen('r1', 'f1')).rejects.toMatchObject({ status: 404, code: 'ATTACHMENT_NOT_FOUND' });
    const fetch = vi.fn<typeof globalThis.fetch>();
    const guarded = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });
    await expect(guarded.cannedResponseAttachmentsOpen('..', 'f1')).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });
});
