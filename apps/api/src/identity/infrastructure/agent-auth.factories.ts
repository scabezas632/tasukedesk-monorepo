import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import type { AgentTokenIssuer, AgentTokenVerifier, ExternalTokenVerifier } from '../application/ports/agent-tokens.js';
import type { UsedTokenStore } from '../application/ports/used-token.store.js';
import type { AgentAuthConfig } from './config/agent-auth.config.js';
import { JoseAgentTokens } from './jose-agent-tokens.js';
import { JoseExternalTokenVerifier } from './jose-external-token.verifier.js';

/** The Tasuke token service, or `undefined` without a signing key: no token can then be issued nor valid. */
export function createAgentTokens(config: AgentAuthConfig, clock: Clock, ids: IdGenerator): (AgentTokenIssuer & AgentTokenVerifier) | undefined {
  return config.tokenKey === undefined ? undefined : new JoseAgentTokens(config.tokenKey.privateKeyPem, config.tokenKey.keyId, clock, ids);
}

/**
 * The verifier of external provider tokens. Always built: the providers are each organization's, read per sign-in (ADR-0046 §7), so an installation whose environment names
 * none still serves the organizations that configured their own.
 */
export function createExternalTokenVerifier(clock: Clock, usedTokens: UsedTokenStore): ExternalTokenVerifier {
  return new JoseExternalTokenVerifier(clock, usedTokens);
}
