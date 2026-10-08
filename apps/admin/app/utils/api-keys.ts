import { problemCode } from './problem';

export interface NewApiKey {
  readonly label: string;
  readonly productId: string;
  readonly scopes: readonly string[];
}

export type CreatedApiKey = { readonly ok: true; readonly id: string; readonly key: string } | { readonly ok: false; readonly code: string };

/**
 * Creates an API key through the BFF. The answer holds the plaintext secret, which the API never returns again: it goes straight to whoever asked, to be shown once, and is kept nowhere
 * here (no store, no cache, no log). An answer without a secret is not a success the panel can show, so it is reported as a failure to tell.
 */
export async function createApiKey(api: (url: string, options: { method: string; body: unknown }) => Promise<unknown>, input: NewApiKey): Promise<CreatedApiKey> {
  try {
    const created = (await api('/api/api-keys', { method: 'POST', body: input })) as { id?: unknown; key?: unknown } | undefined;
    if (typeof created?.id !== 'string' || typeof created.key !== 'string') return { ok: false, code: 'UNKNOWN' };
    return { ok: true, id: created.id, key: created.key };
  } catch (error) {
    return { ok: false, code: problemCode(error) };
  }
}
