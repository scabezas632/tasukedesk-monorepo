import { createClient, TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';

/** A sign-in that could not be done, said so a developer can act on it (no token, no e-mail in the message). */
export class SignInError extends Error {}

export interface Identity {
  readonly subject: string;
  readonly email: string;
}

export interface SessionConfig {
  readonly api: string;
  readonly idp: string;
  readonly fetch?: typeof fetch;
}

/** The panel's callback: the provider only hands a token back to a page on this machine, and a script never follows it. */
const CALLBACK = 'http://localhost:3001/api/auth/callback';
/** A token is renewed this long before it expires. */
const RENEW_MARGIN_MS = 60_000;

/**
 * A token of the development provider for `identity`, obtained the way the browser does: the chooser posts to `/tasuke/sso` and the
 * provider answers a page that carries the signed token in a form field. Node's fetch sends no `Sec-Fetch-Site`, so the provider
 * takes the `Origin` of its own.
 */
export async function providerToken(config: SessionConfig, identity: Identity): Promise<string> {
  const doFetch = config.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(`${config.idp}/tasuke/sso`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(config.idp).origin },
      body: new URLSearchParams({ state: 'dev-seed', redirect_uri: CALLBACK, subject: identity.subject, email: identity.email }),
    });
  } catch {
    throw new SignInError(`The development identity provider does not answer at ${config.idp}. Is it running (pnpm --filter dev-idp dev)?`);
  }
  const html = await response.text();
  const token = /name="subject_token" value="([^"]+)"/.exec(html)?.[1];
  if (!response.ok || token === undefined) throw new SignInError(`The development identity provider refused to sign a token (HTTP ${String(response.status)}).`);
  return token;
}

/** A client whose calls wait and try again when the API says it is busy (429), as often as `attempts` allows. */
export function withRateLimitRetry(client: TasukeClient, options: { readonly attempts?: number; readonly sleep?: (ms: number) => Promise<void> } = {}): TasukeClient {
  const attempts = options.attempts ?? 6;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const wrapped: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(client)) {
    const call = member as (...args: unknown[]) => Promise<unknown>;
    wrapped[name] = async (...args: unknown[]): Promise<unknown> => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await call(...args);
        } catch (error) {
          if (!(error instanceof TasukeApiError) || error.status !== 429 || attempt >= attempts) throw error;
          await sleep(Math.min((error.retryAfterSeconds ?? attempt) * 1000, 30_000));
        }
      }
    };
  }
  return wrapped as unknown as TasukeClient;
}

/** Signs people in through the development provider and the API's token exchange, and hands out one client per person. */
export class Sessions {
  constructor(private readonly config: SessionConfig) {}

  /** The API without credentials (health, the exchange itself). */
  anonymous(): TasukeClient {
    return this.build({ type: 'none' });
  }

  /**
   * The API as this person, as they are NOW (roles and teams are in the token, so a person who was just made a member of a team needs a
   * new session). The token is renewed by itself before it expires.
   */
  async signIn(identity: Identity): Promise<TasukeClient> {
    let current = await this.exchange(identity);
    let renewal: Promise<void> | undefined;
    return this.build({
      type: 'bearer',
      getToken: async () => {
        // Calls that find the token about to expire share one renewal: a provider token is single-use and the exchange is rate limited.
        if (current.expiresAt - Date.now() < RENEW_MARGIN_MS) {
          renewal ??= this.exchange(identity)
            .then((next) => {
              current = next;
            })
            .finally(() => {
              renewal = undefined;
            });
          await renewal;
        }
        return current.accessToken;
      },
    });
  }

  private async exchange(identity: Identity): Promise<{ accessToken: string; expiresAt: number }> {
    const subjectToken = await providerToken(this.config, identity);
    try {
      const { accessToken, expiresIn } = await this.anonymous().authExchange({ subjectToken });
      return { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
    } catch (error) {
      if (error instanceof TasukeApiError) {
        throw new SignInError(
          `The API refused the sign-in of ${identity.subject} (HTTP ${String(error.status)}, ${error.code}). Does the API trust this provider (AGENT_IDENTITY_PROVIDERS), and is the subject an agent of the API (for the admin: BOOTSTRAP_ADMIN_SUBJECT)?`,
        );
      }
      if (error instanceof TasukeNetworkError) throw new SignInError(`The API does not answer at ${this.config.api}. Is it running (pnpm --filter api dev)?`);
      throw error;
    }
  }

  private build(auth: Parameters<typeof createClient>[0]['auth']): TasukeClient {
    return withRateLimitRetry(createClient({ baseUrl: this.config.api, auth, ...(this.config.fetch === undefined ? {} : { fetch: this.config.fetch }) }));
  }

  /** A client that speaks as a product's backend, with its API key. */
  asService(key: string): TasukeClient {
    return this.build({ type: 'apiKey', key });
  }
}
