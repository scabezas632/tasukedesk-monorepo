import type { UsedTokenStore } from '../../src/identity/application/ports/used-token.store.js';
import { USED_TOKEN_STORE } from '../../src/identity/identity.tokens.js';
import type { TestApp } from './app.js';

/**
 * The real Mongo store of the app under test, for a verifier that has to be built before the app exists (it holds local keys). The store is read when a token is claimed, not
 * when the verifier is made, so the e2e tests exercise the shipped single-use rule against the database.
 */
export function lazyUsedTokenStore(app: () => TestApp | undefined): UsedTokenStore {
  const store = (): UsedTokenStore => {
    const testApp = app();
    if (testApp === undefined) throw new Error('the test app is not up yet');
    return testApp.get<UsedTokenStore>(USED_TOKEN_STORE);
  };
  return {
    claim: (provider, jti, expiresAt) => store().claim(provider, jti, expiresAt),
    release: (provider, jti) => store().release(provider, jti),
  };
}
