import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** In the directory database (ADR-0030 §3): the return of the browser names no organization, the attempt does. */
export const SIGN_IN_ATTEMPTS_COLLECTION = 'agent_sign_in_attempts';

/**
 * A sign-in through an OIDC provider in progress (ADR-0046 §3). `_id` is the SHA-256 of the `state`: the state itself, the nonce (a digest too) and the PKCE verifier in the
 * clear are never stored; the verifier is sealed. Nothing of a person: nobody signed in yet. The TTL index drops it once it expired; consuming it deletes it.
 */
export interface SignInAttemptDoc {
  _id: string;
  tenantId: Binary;
  providerId: Binary;
  redirectUri: string;
  nonceHash: string;
  codeVerifier: string;
  createdAt: Date;
  expiresAt: Date;
  /** ADR-0052 §4: the digest of the setup code the sign-in started with, when it did. */
  setupCodeHash?: string | null;
  /** ADR-0069 §6: the digest of the agent invitation the sign-in started with, when it did. */
  invitationHash?: string | null;
  /** ADR-0102 §4.4: the agent a link attempt is bound to, when it is one. */
  linkAgentId?: Binary | null;
  /** ADR-0103 §2: the reference of the MCP authorization the sign-in was started for, when its purpose is `MCP_AUTHORIZATION`. */
  mcpAuthorization?: string | null;
}

export const SignInAttemptSchema = new Schema<SignInAttemptDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    providerId: { type: Schema.Types.UUID, required: true },
    redirectUri: { type: String, required: true },
    nonceHash: { type: String, required: true },
    codeVerifier: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    setupCodeHash: { type: String, required: false },
    invitationHash: { type: String, required: false },
    linkAgentId: { type: Schema.Types.UUID, required: false },
    mcpAuthorization: { type: String, required: false },
  },
  { collection: SIGN_IN_ATTEMPTS_COLLECTION, versionKey: false, timestamps: false },
);

SignInAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
