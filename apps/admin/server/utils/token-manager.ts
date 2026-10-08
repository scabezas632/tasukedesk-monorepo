import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { AgentSession } from '@tasuke/sdk';

/** What the sealed session holds of an API session. Epoch milliseconds, so the cookie stays small and the clock is one number. */
export interface SessionTokens {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: number;
  readonly refreshToken: string;
  readonly sessionExpiresAt: number;
}

/** The API session is over (refused refresh token, or its absolute limit): the panel session must be cleared and the user sent to log in. */
export class SessionEndedError extends Error {
  constructor() {
    super('The API session has ended');
    this.name = 'SessionEndedError';
  }
}

/** The API answered a refresh with something that cannot be a session (no usable end, no life): a fault of the API or of the contract, not a session to keep. Nothing was stored. */
export class InvalidSessionAnswerError extends Error {
  constructor() {
    super('The API answered a refresh with an unusable session');
    this.name = 'InvalidSessionAnswerError';
  }
}

export interface TokenManagerDeps {
  /** `POST /v1/auth/sessions/refresh` with the address of the end user. Throws `TasukeApiError` / `TasukeNetworkError`. */
  readonly refresh: (refreshToken: string, clientAddress: string | undefined) => Promise<AgentSession>;
  readonly now: () => number;
  /** Refresh this long before the access token expires. */
  readonly marginMs?: number;
}

export interface FreshInput {
  /** Identifies the panel session: the unit that serializes refreshes. */
  readonly sessionId: string;
  readonly tokens: SessionTokens;
  readonly clientAddress: string | undefined;
  /** Refresh even if the access token looks valid (the API said 401 to it). */
  readonly force?: boolean;
}

interface Entry {
  current: SessionTokens;
  /** The refresh token the current pair replaced: a cookie that still carries it is stale, not stolen. */
  retiredRefreshToken: string;
}

const DEFAULT_MARGIN_MS = 120_000;

/**
 * Keeps the access token of each panel session fresh. The refresh token rotates on every refresh (ADR-0040), so two refreshes with the same token would make
 * the loser fail and, past the API's grace, revoke the session: the first call refreshes and every other call of that session, concurrent or later, uses its
 * result. A request that arrives with the retired pair (its browser had not stored the new cookie yet) is answered with the current one. The table is per
 * process and bounded by the sessions' own lifetime; with several BFF processes a session needs affinity (docs/09).
 */
export function createTokenManager(deps: TokenManagerDeps) {
  const margin = deps.marginMs ?? DEFAULT_MARGIN_MS;
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<SessionTokens>>();

  const purge = (): void => {
    const now = deps.now();
    for (const [id, entry] of entries) if (entry.current.sessionExpiresAt <= now && !inflight.has(id)) entries.delete(id);
  };

  /**
   * One call to the API, repeated ONCE with the same refresh token when it may have succeeded without the answer reaching us: no answer at all (a timeout, a dropped connection) or a 5xx.
   * The repetition is safe (R4 revised, ADR-0040, second modification): the API derives the successor of a token from a server secret, so inside its 30 second grace window the same token
   * gets the same pair back, even when the first call is still running and commits after the retry. A 401 ends the session, a 429 says wait, and a 409 (not expected) is not repeated.
   */
  async function callWithOneRetry(from: SessionTokens, clientAddress: string | undefined): Promise<AgentSession> {
    try {
      return await deps.refresh(from.refreshToken, clientAddress);
    } catch (error) {
      const mayHaveSucceeded = error instanceof TasukeNetworkError || (error instanceof TasukeApiError && error.status >= 500);
      if (!mayHaveSucceeded) throw error;
      return deps.refresh(from.refreshToken, clientAddress);
    }
  }

  /** A value that is not a time is not a future: a NaN end would never be "past" and the session would never end. Nothing of an answer that fails this is kept. */
  const isUsable = (answer: AgentSession, next: SessionTokens, now: number): boolean => answer.expiresIn > 0 && Number.isFinite(next.accessTokenExpiresAt) && next.sessionExpiresAt > now;

  async function refresh(input: FreshInput, from: SessionTokens): Promise<SessionTokens> {
    try {
      const answer = await callWithOneRetry(from, input.clientAddress);
      const now = deps.now();
      const next: SessionTokens = {
        accessToken: answer.accessToken,
        accessTokenExpiresAt: now + answer.expiresIn * 1000,
        refreshToken: answer.refreshToken,
        sessionExpiresAt: Date.parse(answer.sessionExpiresAt),
      };
      if (!isUsable(answer, next, now)) throw new InvalidSessionAnswerError();
      entries.set(input.sessionId, { current: next, retiredRefreshToken: from.refreshToken });
      purge();
      return next;
    } catch (error) {
      if (error instanceof TasukeApiError && error.status === 401) {
        entries.delete(input.sessionId);
        throw new SessionEndedError();
      }
      throw error; // 429, 5xx, no answer: the session may well be fine, the caller decides what to tell the user
    }
  }

  return {
    async fresh(input: FreshInput): Promise<SessionTokens> {
      const pending = inflight.get(input.sessionId);
      if (pending !== undefined) return pending;
      const entry = entries.get(input.sessionId);
      const tokens = entry !== undefined && input.tokens.refreshToken === entry.retiredRefreshToken ? entry.current : input.tokens;
      const now = deps.now();
      if (!(tokens.sessionExpiresAt > now)) { // also true for a value that is not a time
        entries.delete(input.sessionId);
        throw new SessionEndedError();
      }
      if (input.force !== true && tokens.accessTokenExpiresAt - now > margin) return tokens;
      const started = refresh(input, tokens).finally(() => inflight.delete(input.sessionId));
      inflight.set(input.sessionId, started);
      return started;
    },
    /** Called when the session is cleared (logout, end): nothing about it is kept. */
    forget(sessionId: string): void {
      entries.delete(sessionId);
    },
    size: (): number => entries.size,
  };
}

export type TokenManager = ReturnType<typeof createTokenManager>;
