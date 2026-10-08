import { describe, expect, it, vi } from 'vitest';
import { signOut } from '../logout';

describe('signing out', () => {
  it('is done when the BFF ends the session', async () => {
    const api = vi.fn().mockResolvedValue(undefined);
    expect(await signOut(api)).toBe('done');
    expect(api).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  it('is already over when the session had ended: the 401 sends the user to the login page by itself', async () => {
    expect(await signOut(vi.fn().mockRejectedValue({ statusCode: 401 }))).toBe('ended');
    expect(await signOut(vi.fn().mockRejectedValue({ response: { status: 401 } }))).toBe('ended');
  });

  it('failed when the network or the server did, and the user is still signed in', async () => {
    expect(await signOut(vi.fn().mockRejectedValue(new Error('offline')))).toBe('failed');
    expect(await signOut(vi.fn().mockRejectedValue({ statusCode: 503 }))).toBe('failed');
  });
});
