import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXPIRY, EXPIRY_CHOICES, createPersonalAccessToken, expiresInDays, readAgentChoices, tokenState } from '../personal-access-tokens';

const input = { name: 'ci', expiresInDays: 90 as const };
const refusal = (status: number, data: Record<string, unknown>) => Object.assign(new Error('refused'), { statusCode: status, data: { data } });

describe('creating a personal access token', () => {
  it('asks the BFF for it and hands back the token and its facts, once', async () => {
    const api = vi.fn().mockResolvedValue({ id: 't1', token: 'tsp_abcd_s3cret', prefix: 'abcd', expiresAt: '2027-03-02T10:00:00.000Z' });
    expect(await createPersonalAccessToken(api, input)).toEqual({ ok: true, id: 't1', token: 'tsp_abcd_s3cret', prefix: 'abcd', expiresAt: '2027-03-02T10:00:00.000Z' });
    expect(api).toHaveBeenCalledWith('/api/me/personal-access-tokens', { method: 'POST', body: input });
  });

  it('says why the API refused, with the fields it points at, and has no token to hand back', async () => {
    const outcome = await createPersonalAccessToken(vi.fn().mockRejectedValue(refusal(422, { code: 'VALIDATION_FAILED', errors: [{ pointer: '/name' }] })), input);
    expect(outcome).toEqual({ ok: false, code: 'VALIDATION_FAILED', fields: [{ pointer: '/name' }] });
    expect(JSON.stringify(outcome)).not.toContain('tsp_');
  });

  it('says it could not tell when the answer has no token: one that was made but cannot be shown must not look like a success', async () => {
    expect(await createPersonalAccessToken(vi.fn().mockResolvedValue({ id: 't1' }), input)).toEqual({ ok: false, code: 'UNKNOWN', fields: [] });
  });
});

describe('the lifetime choices', () => {
  it('offer 30, 90 and 365 days and no expiry, with 90 days chosen by default', () => {
    expect(EXPIRY_CHOICES).toEqual(['30', '90', '365', 'never']);
    expect(DEFAULT_EXPIRY).toBe('90');
    expect(EXPIRY_CHOICES.map(expiresInDays)).toEqual([30, 90, 365, null]);
  });
});

describe('the state of a token', () => {
  const now = Date.parse('2026-12-02T12:00:00.000Z');
  it('is revoked when it has a revocation instant, even if it also expired', () => {
    expect(tokenState({ expiresAt: '2026-12-01T00:00:00.000Z', revokedAt: '2026-11-30T00:00:00.000Z' }, now)).toBe('revoked');
  });
  it('is expired once its expiry has passed, and active before it or with none', () => {
    expect(tokenState({ expiresAt: '2026-12-01T00:00:00.000Z', revokedAt: null }, now)).toBe('expired');
    expect(tokenState({ expiresAt: '2027-01-01T00:00:00.000Z', revokedAt: null }, now)).toBe('active');
    expect(tokenState({ expiresAt: null, revokedAt: null }, now)).toBe('active');
  });
});

describe('reading the agents to name the tokens', () => {
  const page = (ids: string[], nextCursor: string | null) => ({ items: ids.map((id) => ({ id, displayName: `Agent ${id}`, active: true, platformAdmin: false })), nextCursor });

  it('follows the cursor to the last page and keeps only what it needs of each agent', async () => {
    const api = vi.fn().mockResolvedValueOnce(page(['a1', 'a2'], 'c 2')).mockResolvedValueOnce(page(['a3'], null));
    expect(await readAgentChoices(api)).toEqual([
      { id: 'a1', displayName: 'Agent a1', active: true },
      { id: 'a2', displayName: 'Agent a2', active: true },
      { id: 'a3', displayName: 'Agent a3', active: true },
    ]);
    expect((api.mock.calls as string[][]).map(([url]) => url)).toEqual(['/api/agents?limit=100', '/api/agents?limit=100&cursor=c%202']);
  });

  it('stops after a bounded number of pages, so an endless cursor cannot loop', async () => {
    const api = vi.fn().mockResolvedValue(page(['a1'], 'again'));
    await readAgentChoices(api);
    expect(api.mock.calls.length).toBe(20);
  });
});
