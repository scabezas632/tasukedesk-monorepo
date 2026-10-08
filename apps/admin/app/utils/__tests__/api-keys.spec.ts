import { describe, expect, it, vi } from 'vitest';
import { createApiKey } from '../api-keys';

const input = { label: 'Backoffice', productId: 'p1', scopes: ['tickets:create' as const] };
const refusal = (code: string) => Object.assign(new Error(code), { statusCode: 403, data: { data: { code } } });

describe('creating an API key', () => {
  it('asks the BFF for it and hands back the secret and the id, once', async () => {
    const api = vi.fn().mockResolvedValue({ id: 'k1', key: 'tsk_abc_secret' });
    expect(await createApiKey(api, input)).toEqual({ ok: true, id: 'k1', key: 'tsk_abc_secret' });
    expect(api).toHaveBeenCalledWith('/api/api-keys', { method: 'POST', body: input });
  });

  it('says why the API refused, and has no secret to hand back', async () => {
    const outcome = await createApiKey(vi.fn().mockRejectedValue(refusal('INSUFFICIENT_ROLE')), input);
    expect(outcome).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });
    expect(JSON.stringify(outcome)).not.toContain('tsk_');
  });

  it('says it could not tell when the answer has no secret: a key that was made but cannot be shown must not look like a success', async () => {
    expect(await createApiKey(vi.fn().mockResolvedValue({ id: 'k1' }), input)).toEqual({ ok: false, code: 'UNKNOWN' });
  });
});
