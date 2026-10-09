import { createParamDecorator, Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { REQUEST_TENANT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { RequestTenant } from '../../../shared/infrastructure/tenancy/request-tenant.js';
import { ResolveContact } from '../../application/resolve-contact.js';
import type { CustomerIdentityLookup } from '../../application/ports/customer-identity.lookup.js';
import type { CustomerTokenVerifier } from '../../application/ports/customer-token.verifier.js';
import { InvalidContactDataError } from '../../domain/contact.errors.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../domain/customer-authentication.errors.js';
import type { CustomerAuthenticationFailureReason } from '../../domain/customer-authentication.errors.js';
import { CUSTOMER_IDENTITY_LOOKUP, CUSTOMER_TOKEN_VERIFIER } from '../../contacts.tokens.js';
import { RESOLVED_CUSTOMER_PRODUCT } from './customer-cors.middleware.js';
import type { ResolvedCustomerProduct } from './customer-cors.middleware.js';
import { PRODUCT_KEY_HEADER } from './product-key.header.js';

/** The CONTACT `ActorRef` the guard leaves on the request (the framework request object is not typed here). */
export type ContactActor = Extract<ActorRef, { type: 'CONTACT' }>;

/** Where the guard leaves the actor. A key of its own: an agent guard never reads it and this one never reads the agent's. */
export const CONTACT_ACTOR_KEY = 'tasukeContact';

interface AuthenticatedRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  [CONTACT_ACTOR_KEY]?: ContactActor;
  /** The product the CORS middleware already read for a browser request (ADR-0044). */
  readonly [RESOLVED_CUSTOMER_PRODUCT]?: ResolvedCustomerProduct;
}

/** RFC 9110 requires every 401 to challenge; RFC 6750: the bare scheme. */
const BEARER_CHALLENGE = { 'WWW-Authenticate': 'Bearer' } as const;

/** RFC 6750 `b64token`: a JWT is base64url segments joined by dots. */
const BEARER = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/i;

/** What the widget's `product-key` looks like: short and plain, so nothing else is ever looked up or logged. */
const PRODUCT_KEY = /^[A-Za-z0-9-]{1,64}$/;

/** The actor of the authentication itself: the contact does not exist yet when the token is verified, so it cannot be the actor of its own creation. */
const authenticationIn = (tenantId: TenantId): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'contact-authentication' });

/**
 * Authenticates a customer (golden rules 3, 9, 10; ADR-0023). The widget names its product with `product-key`; the bearer token
 * is verified ONLY with that product's keys and issuer, with the audience `tasuke-contact` (agent tokens and staff provider
 * tokens fail here), and the `ContactResolver` turns its claims into a contact, creating or updating it when needed. The
 * result is the CONTACT `ActorRef` { tenantId, contactId, productId, companyScope }, in the tenant it stamped for the request (ADR-0030). It only authenticates: authorization stays in
 * the use case policies, and a customer only ever sees their own tickets (or their company's, with `companyScope`).
 *
 * Every authentication failure is the same 401 problem (with a `Bearer` challenge): the caller cannot tell a bad token from
 * an unknown product or one that never configured its customer identity. The reason goes to the log as a constant code, never
 * the token, the `Authorization` header, the address, the name or the external user id. A product whose key set cannot be
 * used is not the caller's failure: it answers a retryable 503.
 */
@Injectable() // Nest builds a guard named in `@UseGuards` itself, in the module of the controller: the module imports ContactsModule
export class ContactAuthGuard implements CanActivate {
  private readonly logger = new Logger(ContactAuthGuard.name);

  constructor(
    @Inject(CUSTOMER_IDENTITY_LOOKUP) private readonly products: CustomerIdentityLookup,
    @Inject(CUSTOMER_TOKEN_VERIFIER) private readonly tokens: CustomerTokenVerifier,
    @Inject(ResolveContact) private readonly resolveContact: ResolveContact,
    @Inject(REQUEST_TENANT) private readonly tenant: RequestTenant,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const productKey = request.headers[PRODUCT_KEY_HEADER.toLowerCase()];
    if (typeof productKey !== 'string' || !PRODUCT_KEY.test(productKey)) return this.reject('INVALID_PRODUCT_KEY');
    const header = request.headers['authorization'];
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
    if (token === undefined) return this.reject('MISSING_CREDENTIALS');
    const tenantId = this.tenant.stamp(); // before any store is asked: the product, then the contact, belong to it

    const readByCors = request[RESOLVED_CUSTOMER_PRODUCT];
    const product = readByCors?.productKey === productKey ? readByCors.product : await this.products.findByProductKey(productKey);
    if (product.isNone()) return this.reject('UNKNOWN_PRODUCT');
    const { productId, config } = product.unwrap();
    if (config === null) return this.reject('PRODUCT_NOT_CONFIGURED');

    const verified = await this.tokens.verify(token, config);
    if (verified.isErr()) {
      const error = verified.unwrapErr();
      if (error instanceof CustomerIdentityUnavailableError) {
        this.logger.warn(`contact_auth_identity_unavailable product=${error.productId} reason=${error.reason}`);
        throw new DomainProblemException(error);
      }
      return this.reject(error.reason);
    }
    const claims = verified.unwrap();

    const resolved = await this.resolveContact.execute({
      actor: authenticationIn(tenantId),
      systemUser: {
        productId,
        externalUserId: claims.externalUserId,
        email: claims.email,
        displayName: claims.displayName,
        ...(claims.companyName === undefined ? {} : { companyName: claims.companyName }),
      },
    });
    if (resolved.isErr()) {
      const error = resolved.unwrapErr();
      if (error instanceof InvalidContactDataError) return this.reject('INVALID_CLAIMS'); // claims a contact cannot be made of
      // Only a lost race that kept losing is left (a duplicate address or identity, a stale write; ADR-0032). It is not the caller's
      // credential, so it is neither a 401 nor an authentication failure in the log: it goes back as the 409 it is, and a retry may succeed.
      throw new DomainProblemException(error);
    }
    const { contactId, companyId } = resolved.unwrap();
    // The scope is the product's word AND a company to scope to: a company-wide view of nothing is no view at all.
    request[CONTACT_ACTOR_KEY] = { type: 'CONTACT', tenantId, contactId, productId, companyScope: claims.companyScope && companyId !== null };
    return true;
  }

  private reject(reason: CustomerAuthenticationFailureReason): never {
    this.logger.warn(`contact_auth_failed reason=${reason}`);
    throw new DomainProblemException(new CustomerAuthenticationFailedError(reason), BEARER_CHALLENGE);
  }
}

/** The CONTACT actor `ContactAuthGuard` left on the request, if it ran: for a guard that chooses between mechanisms (it composes the guards, it never authenticates by itself). */
export const contactActorOf = (request: unknown): ContactActor | undefined => (request as AuthenticatedRequest)[CONTACT_ACTOR_KEY];

/** The authenticated customer's `ActorRef`. Only valid on routes protected by `ContactAuthGuard`. */
export const CurrentContact = createParamDecorator((_: unknown, context: ExecutionContext): ContactActor => {
  const actor = context.switchToHttp().getRequest<AuthenticatedRequest>()[CONTACT_ACTOR_KEY];
  if (actor === undefined) throw new Error('CurrentContact used on a route without ContactAuthGuard');
  return actor;
});
