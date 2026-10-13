import { describe, expect, it } from 'vitest';
import { GoogleOAuthClient } from '../google-oauth.client.js';

const ENDPOINTS = { authorizationUrl: 'https://google.test/auth', tokenUrl: 'https://google.test/token', revokeUrl: 'https://google.test/revoke' };

/** The client in use may change between two reads (a save from the panel, ADR-0052 §5): one call reads the id and the secret together, once. */
describe('GoogleOAuthClient with the client read when it is used', () => {
  it('sends the id and the secret of the same client in one refresh, reading them once', async () => {
    let reads = 0;
    const clients = [{ clientId: 'first', clientSecret: 'first-secret' }, { clientId: 'second', clientSecret: 'second-secret' }];
    const sent: URLSearchParams[] = [];
    const fetchImpl = ((_url: string, init: RequestInit) => {
      sent.push(new URLSearchParams(init.body as string));
      return Promise.resolve(new Response(JSON.stringify({ access_token: 'token', expires_in: 3600 }), { status: 200 }));
    }) as typeof fetch;
    const oauth = new GoogleOAuthClient({ ...ENDPOINTS, credentials: () => clients[reads++] ?? { clientId: '', clientSecret: '' } }, fetchImpl);

    await oauth.refresh('refresh-token', new Date());

    expect(reads).toBe(1);
    expect([sent[0]?.get('client_id'), sent[0]?.get('client_secret')]).toEqual(['first', 'first-secret']);
  });
});
