import type { Option } from '../../../shared/kernel/result.js';
import type { CustomerTokenClaims } from './customer-token.verifier.js';

/** What a product said of its customer, kept until the browser that began the visit comes for it (ADR-0176 §4). Personal data, forgotten once it is taken, or when the token expires. */
export interface PortalReturn {
  /** The digest of the code that browser brings. Never the code. */
  readonly codeHash: string;
  /** The one use of the token of the product. */
  readonly tokenKey: string;
  readonly domain: string;
  readonly nonce: string;
  /** The keys and the issuer it was verified with (`identityPrint`). */
  readonly identity: string;
  readonly customer: Omit<CustomerTokenClaims, 'tokenData'>;
  readonly returnedAt: Date;
  readonly expiresAt: Date;
  /** Until then, the token is remembered as used. */
  readonly rememberedUntil: Date;
}

/** ADR-0176 §5: who is in, and what the product said of them. No name, address nor id of the product: the contact has them. */
export interface PortalSession {
  readonly id: string;
  /** The digest of what the cookie holds. Never the value. */
  readonly secretHash: string;
  readonly domain: string;
  readonly identity: string;
  readonly contactId: string;
  readonly companyScope: boolean;
  readonly openedAt: Date;
  readonly expiresAt: Date;
}

export interface PortalSessionStore {
  /** `false`, and nothing kept, when the token was already used. Atomic: of several with the same token, one is kept. */
  keepReturn(returned: PortalReturn): Promise<boolean>;
  /** Takes what a code stands for, once, whoever brings it: of several that bring it at once, one gets it. `None` when it expired. */
  takeReturn(codeHash: string, now: Date): Promise<Option<PortalReturn>>;
  open(session: PortalSession): Promise<void>;
  bySecret(secretHash: string): Promise<Option<PortalSession>>;
  byId(id: string): Promise<Option<PortalSession>>;
  /** One that is not there is no error. */
  end(secretHash: string): Promise<void>;
}
