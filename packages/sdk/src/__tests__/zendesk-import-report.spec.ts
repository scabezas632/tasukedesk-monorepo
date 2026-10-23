import { describe, expect, it, vi } from 'vitest';
import { createClient, TasukeApiError } from '../index.js';

const csv = 'zendeskId,number,outcome\r\n101,IBU-1,imported\r\n';
const reportResponse = () => new Response(csv, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="r.csv"' } });

/** P5 review: the report of a Zendesk import run streamed through (the panel's BFF) instead of read whole. */
describe('zendeskImportReportOpen (ADR-0079 §5)', () => {
  it('opens the report as the raw response, unread, with the token and the format', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(reportResponse()));
    const client = createClient({ baseUrl: 'https://desk.example.com/', auth: { type: 'bearer', getToken: () => 'agent-token' }, fetch });

    const response = await client.zendeskImportReportOpen('run/1', { format: 'csv' });

    expect(response.bodyUsed).toBe(false);
    expect(await response.text()).toBe(csv);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://desk.example.com/v1/imports/zendesk/runs/run%2F1/report?format=csv');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer agent-token');
    expect(init?.method).toBe('GET');
  });

  it('asks for the default format (JSON) when none is given', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })));
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });

    await client.zendeskImportReportOpen('r1');

    expect(fetch.mock.calls[0]?.[0]).toBe('https://desk.example.com/v1/imports/zendesk/runs/r1/report');
  });

  it('turns a refusal into a TasukeApiError, as any other call', async () => {
    const problem = () => new Response(JSON.stringify({ type: 'https://desk.example.com/problems/insufficient-role', title: 'Forbidden', status: 403, code: 'INSUFFICIENT_ROLE' }), { status: 403, headers: { 'content-type': 'application/problem+json' } });
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch: () => Promise.resolve(problem()) });

    await expect(client.zendeskImportReportOpen('r1')).rejects.toBeInstanceOf(TasukeApiError);
    await expect(client.zendeskImportReportOpen('r1')).rejects.toMatchObject({ status: 403, code: 'INSUFFICIENT_ROLE' });
  });

  it('refuses a dot segment as an id before any request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch });

    await expect(client.zendeskImportReportOpen('..')).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });
});
