import { createHash } from 'node:crypto';
import type { KeyedHasher } from '../../../shared/application/keyed-hasher.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { FieldRequestClaims } from '../../application/field-request-access.js';
import type { FieldRequestLinkStore } from './field-request-link.store.js';

const PURPOSE = 'tasuke-field-request-token-v1';
/** 128 bits: nobody guesses one, and the address fits in a line of a plain-text e-mail. */
const TOKEN_BYTES = 16;
const TOKEN = /^[\w-]{22}$/;

/** ADR-0145 §9: the token of the link of a request: a short code that says nothing by itself, of one request of one organization. */
export interface FieldRequestTokens {
  /** `false` without a sealing key: no link can be made. */
  readonly available: boolean;
  issue(input: { readonly requestId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string>;
  /** Whose the link is, not whether it still works: the use case reads the request, with its expiry. `undefined` for a token nobody issued. */
  verify(token: string): Promise<FieldRequestClaims | undefined>;
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * The token is derived from its request with a key of its own (from the sealing key), not drawn at random: an e-mail tried again carries the same link, and one whose first
 * try left without an answer keeps a link that works. Only its hash is kept, so whoever reads the database cannot open the page, and a link outlives a change of key.
 */
export function createFieldRequestTokens(hasher: KeyedHasher, links: FieldRequestLinkStore): FieldRequestTokens {
  return {
    available: hasher.available,
    issue: async ({ requestId, tenantId, expiresAt }) => {
      const digest = hasher.digest(PURPOSE, `${tenantId}:${requestId}`);
      if (digest === undefined) throw new Error('The link of a field request requires a configured sealing key');
      const token = Buffer.from(digest, 'hex').subarray(0, TOKEN_BYTES).toString('base64url');
      await links.record({ tokenHash: hashOf(token), requestId, tenantId, expiresAt });
      return token;
    },
    verify: (token) => (TOKEN.test(token) ? links.find(hashOf(token)) : Promise.resolve(undefined)),
  };
}
