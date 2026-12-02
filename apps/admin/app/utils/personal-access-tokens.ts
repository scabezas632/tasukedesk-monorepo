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

export interface AgentChoice {
  readonly id: string;
  readonly displayName: string;
  readonly active: boolean;
}

const AGENT_PAGE = 100;
const MAX_AGENT_PAGES = 20;

/**
 * Every agent of the organization, to name the owners of the tokens and to filter by one: the pages of `GET /api/agents` one after the other, up to a bound so a cursor that never ends cannot
 * loop. An owner that is not in what was read is shown as unknown, never by an id.
 */
export async function readAgentChoices(api: <T>(url: string) => Promise<T>): Promise<AgentChoice[]> {
  const choices: AgentChoice[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_AGENT_PAGES; page += 1) {
    const url = `/api/agents?limit=${String(AGENT_PAGE)}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
    const read: { items: ReadonlyArray<{ id: string; displayName: string; active: boolean }>; nextCursor: string | null } = await api(url);
    for (const agent of read.items) choices.push({ id: agent.id, displayName: agent.displayName, active: agent.active });
    if (read.nextCursor === null) break;
    cursor = read.nextCursor;
  }
  return choices;
}
