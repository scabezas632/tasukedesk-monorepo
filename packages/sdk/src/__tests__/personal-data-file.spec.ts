import { describe, expect, it, vi } from 'vitest';
import { createClient, TasukeApiError } from '../index.js';

const zip = () => new Response(Uint8Array.from([0x50, 0x4b, 0xff, 0x00]), { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-length': '4' } });
const clientOver = (fetch: typeof globalThis.fetch) => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 'agent-token' }, fetch });

/** The file may be as big as everything that a person sent in years: the panel's BFF streams it through. */
describe('the file with the data of a person (ADR-0191 §3)', () => {
  it('opens it as the raw response, unread, with the token', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(zip()));
    const response = await clientOver(fetch).personalDataFileOpen('request/1');
    expect(response.bodyUsed).toBe(false);
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0x50, 0x4b, 0xff, 0x00]);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://desk.example.com/v1/privacy/requests/request%2F1/file');
    expect([init?.method, new Headers(init?.headers).get('authorization')]).toEqual(['GET', 'Bearer agent-token']);
  });

  it('reads it whole as a Blob with its exact bytes, never as text', async () => {
    const blob = (await clientOver(() => Promise.resolve(zip())).disclosuresDownload('r1')) as unknown as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0x50, 0x4b, 0xff, 0x00]);
  });

  it('turns a refusal into a TasukeApiError, as any other call', async () => {
    const problem = () => new Response(JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 409, code: 'PERSONAL_DATA_FILE_NOT_READY' }), { status: 409, headers: { 'content-type': 'application/problem+json' } });
    const refused = clientOver(() => Promise.resolve(problem())).personalDataFileOpen('r1');
    await expect(refused).rejects.toBeInstanceOf(TasukeApiError);
    await expect(refused).rejects.toMatchObject({ status: 409, code: 'PERSONAL_DATA_FILE_NOT_READY' });
  });
});
