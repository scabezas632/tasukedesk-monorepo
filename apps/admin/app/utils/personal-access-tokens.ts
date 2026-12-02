import { problemCode, problemFieldErrors } from './problem';
import type { ProblemFieldError } from './problem';

/** ADR-0131 §3: the lifetimes a token is created with, and the one chosen by default. `never` is no expiry. */
export const EXPIRY_CHOICES = ['30', '90', '365', 'never'] as const;
export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number];
export const DEFAULT_EXPIRY: ExpiryChoice = '90';

export type ExpiresInDays = 30 | 90 | 365 | null;
export const expiresInDays = (choice: ExpiryChoice): ExpiresInDays => (choice === 'never' ? null : (Number(choice) as 30 | 90 | 365));

export interface NewPersonalAccessToken {
  readonly name: string;
  readonly expiresInDays: ExpiresInDays;
}

export type CreatedPersonalAccessToken =
  | { readonly ok: true; readonly id: string; readonly token: string; readonly prefix: string; readonly expiresAt: string | null }
  | { readonly ok: false; readonly code: string; readonly fields: readonly ProblemFieldError[] };

/**
 * Creates a personal access token through the BFF. The answer holds the plaintext token, which the API never returns again: it goes straight to whoever asked, to be shown once, and is
 * kept nowhere here (no store, no cache, no log). An answer without a token is not a success the panel can show, so it is reported as a failure to tell.
 */
export async function createPersonalAccessToken(api: (url: string, options: { method: string; body: unknown }) => Promise<unknown>, input: NewPersonalAccessToken): Promise<CreatedPersonalAccessToken> {
  try {
    const created = (await api('/api/me/personal-access-tokens', { method: 'POST', body: input })) as { id?: unknown; token?: unknown; prefix?: unknown; expiresAt?: unknown } | undefined;
    if (typeof created?.id !== 'string' || typeof created.token !== 'string') return { ok: false, code: 'UNKNOWN', fields: [] };
    return { ok: true, id: created.id, token: created.token, prefix: typeof created.prefix === 'string' ? created.prefix : '', expiresAt: typeof created.expiresAt === 'string' ? created.expiresAt : null };
  } catch (error) {
    return { ok: false, code: problemCode(error), fields: problemFieldErrors(error) };
  }
}

export type TokenState = 'active' | 'expired' | 'revoked';

/** Whether a token still works: revoked wins over expired, because a revocation is what the agent did. */
export function tokenState(token: { readonly expiresAt: string | null; readonly revokedAt: string | null }, now: number): TokenState {
  if (token.revokedAt !== null) return 'revoked';
  return token.expiresAt !== null && Date.parse(token.expiresAt) <= now ? 'expired' : 'active';
}
