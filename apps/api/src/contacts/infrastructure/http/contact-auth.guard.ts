import { createParamDecorator, Inject, Injectable, Logger, SetMetadata } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { companyScopeOf, systemUserOf } from '../../application/customer-claims.js';
import { PortalSessions } from '../../application/portal-sessions.js';
import { ResolveContact } from '../../application/resolve-contact.js';
import type { CustomerIdentityLookup } from '../../application/ports/customer-identity.lookup.js';
import { EMPTY_CUSTOMER_TOKEN_DATA } from '../../application/ports/customer-token.verifier.js';
import type { CustomerIdentityConfig, CustomerIdentityOwner, CustomerTokenData, CustomerTokenVerifier } from '../../application/ports/customer-token.verifier.js';
import { InvalidContactDataError } from '../../domain/contact.errors.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../domain/customer-authentication.errors.js';
import type { CustomerAuthenticationFailureReason } from '../../domain/customer-authentication.errors.js';
import { CUSTOMER_IDENTITY_LOOKUP, CUSTOMER_TOKEN_VERIFIER } from '../../contacts.tokens.js';
import { RESOLVED_CUSTOMER_GROUP, RESOLVED_CUSTOMER_PRODUCT } from './customer-cors.middleware.js';
import type { ResolvedCustomerGroup, ResolvedCustomerProduct } from './customer-cors.middleware.js';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from './widget-key.headers.js';

/** The CONTACT `ActorRef` the guard leaves on the request (the framework request object is not typed here). */
export type ContactActor = Extract<ActorRef, { type: 'CONTACT' }>;

/** Where the guard leaves the actor. A key of its own: an agent guard never reads it and this one never reads the agent's. */
export const CONTACT_ACTOR_KEY = 'tasukeContact';

/** ADR-0118 §7, §8: where the guard leaves the options and context the token carried, apart from the actor: data, never authorization (golden rule 9). */
export const CUSTOMER_TOKEN_DATA_KEY = 'tasukeCustomerTokenData';

interface AuthenticatedRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  [CONTACT_ACTOR_KEY]?: ContactActor;
  [CUSTOMER_TOKEN_DATA_KEY]?: CustomerTokenData;
  /** The product the CORS middleware already read for a browser request (ADR-0044). */
  readonly [RESOLVED_CUSTOMER_PRODUCT]?: ResolvedCustomerProduct;
  /** The group the CORS middleware already read for a browser request of a group's widget (ADR-0116 §2). */
  readonly [RESOLVED_CUSTOMER_GROUP]?: ResolvedCustomerGroup;
}

interface NamedWidget {
  readonly tenantId: TenantId;
  /** Whose widget the request came through, once its key named something the directory knows: the scope of the actor and of the contact's identity. */
  readonly owner: CustomerIdentityOwner;
  readonly config: CustomerIdentityConfig | null;
}

/** RFC 9110 requires every 401 to challenge; RFC 6750: the bare scheme. */
export const BEARER_CHALLENGE = { 'WWW-Authenticate': 'Bearer' } as const;

/** RFC 6750 `b64token`: a JWT is base64url segments joined by dots. */
const BEARER = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/i;

/** What the widget's `product-key` (and a group's `group-key`, ADR-0116 §2) looks like: short and plain, so nothing else is ever looked up or logged. */
const WIDGET_KEY = /^[A-Za-z0-9-]{1,64}$/;

/** The key a widget named, once its shape was checked: a product's `product-key` or a group's `group-key` (ADR-0116 §2), or why neither can be read. */
type WidgetKey =
  | { readonly kind: 'PRODUCT' | 'GROUP'; readonly key: string }
  | { readonly kind: 'INVALID'; readonly reason: Extract<CustomerAuthenticationFailureReason, 'INVALID_PRODUCT_KEY' | 'INVALID_GROUP_KEY'> };

/** A `group-key`, when present, decides the kind (the guard refused both keys together before); otherwise the `product-key` must be there. */
function widgetKeyOf(productKey: string | string[] | undefined, groupKey: string | string[] | undefined): WidgetKey {
  if (groupKey !== undefined) return typeof groupKey === 'string' && WIDGET_KEY.test(groupKey) ? { kind: 'GROUP', key: groupKey } : { kind: 'INVALID', reason: 'INVALID_GROUP_KEY' };
  return typeof productKey === 'string' && WIDGET_KEY.test(productKey) ? { kind: 'PRODUCT', key: productKey } : { kind: 'INVALID', reason: 'INVALID_PRODUCT_KEY' };
}

const ALLOWS_PORTAL_SESSION = 'tasuke:allows-portal-session';

/**
 * ADR-0176 §5: a route of the academy, which whoever entered a portal opens with the short token of their session, besides the customers of the widget. Any other route refuses that token: neither a
 * ticket nor anything of the team opens with it (golden rule 10).
 */
export const AllowsPortalSession = (): ClassDecorator & MethodDecorator => SetMetadata(ALLOWS_PORTAL_SESSION, true);

const reflector = new Reflector();

/** The actor of the authentication itself: the contact does not exist yet when the token is verified, so it cannot be the actor of its own creation. */
const authenticationIn = (tenantId: TenantId): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'contact-authentication' });

/** Leaves the customer on the request, for `@CurrentContact()`. */
function letIn(
  request: AuthenticatedRequest,
  { tenantId, owner, contactId, companyScope, tokenData }: Pick<NamedWidget, 'tenantId' | 'owner'> & { readonly contactId: string; readonly companyScope: boolean; readonly tokenData?: CustomerTokenData | undefined },
): true {
  request[CONTACT_ACTOR_KEY] = owner.productId !== undefined ? { type: 'CONTACT', tenantId, contactId, productId: owner.productId, companyScope } : { type: 'CONTACT', tenantId, contactId, groupId: owner.groupId, companyScope };
  request[CUSTOMER_TOKEN_DATA_KEY] = tokenData ?? EMPTY_CUSTOMER_TOKEN_DATA;
  return true;
}

/**
 * Authenticates a customer (golden rules 3, 9, 10; ADR-0023). The widget names its product with `product-key`; the bearer token
 * is verified ONLY with that product's keys and issuer, with the audience `tasuke-contact` (agent tokens and staff provider
 * tokens fail here), and the `ContactResolver` turns its claims into a contact, creating or updating it when needed. The
 * result is the CONTACT `ActorRef` { tenantId, contactId, productId, companyScope }, in the tenant of its product (the global directory, ADR-0030). The widget of a product
 * group (ADR-0116 §2) names the group with `group-key` instead: the token is verified with the GROUP's keys and issuer, the contact is resolved by `(groupId, sub)`, and the
 * actor carries the `groupId` and no product. A request with both keys is the generic 401. It only authenticates: authorization stays in
 * the use case policies, and a customer only ever sees their own tickets: `companyScope` opens the training progress of their company (ADR-0170 §10), and no ticket yet.
 *
 * Where the route says so (`AllowsPortalSession`), the token may be the one of a session of a portal instead (ADR-0176 §5), which names a contact that was resolved when they entered.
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
    @Inject(ResolveContact) private readonly resolveContact: Pick<ResolveContact, 'execute'>,
    @Inject(PortalSessions) private readonly portals: Pick<PortalSessions, 'isToken' | 'customerOf'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const productKey = request.headers[PRODUCT_KEY_HEADER.toLowerCase()];
    const groupKey = request.headers[GROUP_KEY_HEADER.toLowerCase()];
    // ADR-0116 §2: a widget is a product's or a group's, never both: a request with the two keys is refused before anything is read.
    if (productKey !== undefined && groupKey !== undefined) return this.reject('CONFLICTING_KEYS');
    const widget = widgetKeyOf(productKey, groupKey);
    if (widget.kind === 'INVALID') return this.reject(widget.reason);
    const header = request.headers['authorization'];
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
    if (token === undefined) return this.reject('MISSING_CREDENTIALS');

    // ADR-0030 §3: the key names the tenant through the global directory, which the lookup stamps before it reads the product (or the group); the contact is
    // then resolved in it. A key the directory does not know is the same 401 as any other failure.
    const named = widget.kind === 'GROUP' ? await this.groupNamed(request, widget.key) : await this.productNamed(request, widget.key);
    const { tenantId, owner, config } = named;
    if (this.portals.isToken(token)) {
      if (reflector.getAllAndOverride<boolean | undefined>(ALLOWS_PORTAL_SESSION, [context.getHandler(), context.getClass()]) !== true) return this.reject('PORTAL_TOKEN_NOT_ALLOWED');
      const customer = await this.portals.customerOf(token, owner);
      return customer.isNone() ? this.reject('PORTAL_SESSION_ENDED') : letIn(request, { tenantId, owner, ...customer.unwrap() });
    }
    if (config === null) return this.reject(owner.productId !== undefined ? 'PRODUCT_NOT_CONFIGURED' : 'GROUP_NOT_CONFIGURED');

    const verified = await this.tokens.verify(token, config);
    if (verified.isErr()) {
      const error = verified.unwrapErr();
      if (error instanceof CustomerIdentityUnavailableError) {
        this.logger.warn(`contact_auth_identity_unavailable ${owner.productId !== undefined ? 'product' : 'group'}=${error.ownerId} reason=${error.reason}`);
        throw new DomainProblemException(error);
      }
      return this.reject(error.reason);
    }
    const claims = verified.unwrap();
    const resolved = await this.resolveContact.execute({ actor: authenticationIn(tenantId), systemUser: systemUserOf(owner, claims) });
    if (resolved.isErr()) {
      const error = resolved.unwrapErr();
      if (error instanceof InvalidContactDataError) return this.reject('INVALID_CLAIMS'); // claims a contact cannot be made of
      // Only a lost race that kept losing is left (a duplicate address or identity, a stale write; ADR-0032). It is not the caller's
      // credential, so it is neither a 401 nor an authentication failure in the log: it goes back as the 409 it is, and a retry may succeed.
      throw new DomainProblemException(error);
    }
    const contact = resolved.unwrap();
    return letIn(request, { tenantId, owner, contactId: contact.contactId, companyScope: companyScopeOf(claims, contact), tokenData: claims.tokenData });
  }

  private async productNamed(request: AuthenticatedRequest, productKey: string): Promise<NamedWidget> {
    const readByCors = request[RESOLVED_CUSTOMER_PRODUCT];
    const product = readByCors?.productKey === productKey ? readByCors.product : await this.products.findByProductKey(productKey);
    if (product.isNone()) return this.reject('UNKNOWN_PRODUCT');
    const { tenantId, productId, config } = product.unwrap();
    return { tenantId, owner: { productId }, config };
  }

  /** ADR-0116 §2: the group a `group-key` names, read by the CORS middleware for a browser request or here; the token is verified with the group's identity only. */
  private async groupNamed(request: AuthenticatedRequest, groupKey: string): Promise<NamedWidget> {
    const readByCors = request[RESOLVED_CUSTOMER_GROUP];
    const group = readByCors?.groupKey === groupKey ? readByCors.group : await this.products.findByGroupKey(groupKey);
    if (group.isNone()) return this.reject('UNKNOWN_GROUP');
    const { tenantId, groupId, config } = group.unwrap();
    return { tenantId, owner: { groupId }, config };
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

/** The custom field data `ContactAuthGuard` left on the request (ADR-0118 §7, §8), if it ran. */
export const customerTokenDataOf = (request: unknown): CustomerTokenData | undefined => (request as AuthenticatedRequest)[CUSTOMER_TOKEN_DATA_KEY];

/** The options and context the authenticated customer's token carried (empty when it carried none). Only valid on routes protected by `ContactAuthGuard`. */
export const CurrentCustomerTokenData = createParamDecorator((_: unknown, context: ExecutionContext): CustomerTokenData => {
  const data = customerTokenDataOf(context.switchToHttp().getRequest());
  if (data === undefined) throw new Error('CurrentCustomerTokenData used on a route without ContactAuthGuard');
  return data;
});

/**
 * The custom field data of a customer's token on a route a customer shares with another caller (`ServiceOrContactGuard`, `ContactOrAgentGuard`): `undefined` when the
 * request was not authenticated as a customer (an API key, an agent), so a service or an agent never reads data of a token it did not present.
 */
export const OptionalCustomerTokenData = createParamDecorator((_: unknown, context: ExecutionContext): CustomerTokenData | undefined => customerTokenDataOf(context.switchToHttp().getRequest()));
