import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidContactDataError } from '../domain/contact.errors.js';
import { PortalSignInFailedError } from '../domain/portal-session.errors.js';
import type { PortalSignInFailureReason } from '../domain/portal-session.errors.js';
import { companyScopeOf, systemUserOf } from './customer-claims.js';
import { portalIdentityOf } from './portal-identity.js';
import type { PortalIdentityLookup } from './portal-identity.js';
import { PORTAL_SESSION_SECONDS } from './portal-sessions.js';
import type { CustomerPortals } from './ports/customer-portals.js';
import type { PortalSessionStore } from './ports/portal-session.store.js';
import type { PortalSecrets, PortalSignInVerifier } from './ports/portal-tokens.js';
import type { ResolveContact } from './resolve-contact.js';

/** «Una visita vence a los 15 minutos, para dar tiempo a recuperar una contraseña.» */
export const PORTAL_VISIT_SECONDS = 15 * 60;
/** What a browser has to come from the return to the end of the visit: one redirection. */
export const PORTAL_RETURN_SECONDS = 2 * 60;

const failed = (reason: PortalSignInFailureReason): Err<PortalSignInFailedError> => Err(new PortalSignInFailedError(reason));
const after = (now: Date, seconds: number): Date => new Date(now.getTime() + seconds * 1000);

/**
 * A visit, whole in the cookie of the browser that began it: nothing of it is kept here. `secret`, until when, and the page that was asked for, as text. What the product is told, and signs, is the digest of
 * the first two and the domain, from which nobody gets them back.
 */
interface Visit {
  readonly secret: string;
  readonly until: number;
  readonly place: string | null;
}
/** What a cookie keeps of a query: neither what ends it nor what starts another. */
const PLACE = /^[a-z0-9=&-]{1,400}$/;
const VISIT = /^([A-Za-z0-9_-]{1,64})\.(\d{10})(?:\.([a-z0-9=&-]{1,400}))?$/;
const written = ({ secret, until, place }: Visit): string => [secret, until, ...(place === null ? [] : [place])].join('.');
function read(raw: string | undefined): Visit | undefined {
  const [, secret, until, place] = VISIT.exec(raw ?? '') ?? [];
  return secret === undefined || until === undefined ? undefined : { secret, until: Number(until), place: place ?? null };
}
const nonceOf = (secrets: Pick<PortalSecrets, 'digest'>, domain: string, { secret, until }: Visit): string => secrets.digest(`tasuke-portal-visit ${domain} ${secret} ${until}`);

/** ADR-0176 §4, «Entrar con …»: begins a visit, which only its browser can end. */
export class BeginPortalVisit {
  constructor(private readonly deps: { readonly portals: CustomerPortals; readonly secrets: PortalSecrets; readonly clock: Clock }) {}

  /** `visit` is for a cookie, and `location` is the page of the product. `place`: the query of the page they asked for, which comes back at the end as it was. It is not told where to come back: it knows. */
  async execute({ domain, place }: { readonly domain: string; readonly place?: string | undefined }): Promise<Result<{ readonly visit: string; readonly expiresAt: Date; readonly location: string }, PortalSignInFailedError>> {
    const { portals, secrets, clock } = this.deps;
    const portal = await portals.onAt(domain);
    if (portal.isNone()) return failed('NO_PORTAL');
    const until = Math.floor(clock.now().getTime() / 1000) + PORTAL_VISIT_SECONDS;
    const visit: Visit = { secret: secrets.next(), until, place: place !== undefined && PLACE.test(place) ? place : null };
    const location = new URL(portal.unwrap().signInUrl);
    location.searchParams.set('nonce', nonceOf(secrets, domain, visit));
    return Ok({ visit: written(visit), expiresAt: new Date(until * 1000), location: location.href });
  }
}

interface ReturnDeps {
  readonly portals: CustomerPortals;
  readonly identities: PortalIdentityLookup;
  readonly verifier: PortalSignInVerifier;
  readonly store: Pick<PortalSessionStore, 'keepReturn'>;
  readonly secrets: PortalSecrets;
  readonly clock: Clock;
}

/**
 * The browser comes back with the token of the product, in the body of a form that another site sent: whoever brings it may not be who began the visit, so nobody is let in here. What it says is kept
 * under a code that serves once, for the browser that began.
 */
export class ReturnToPortal {
  constructor(private readonly deps: ReturnDeps) {}

  async execute({ domain, token }: { readonly domain: string; readonly token: string }): Promise<Result<{ readonly code: string }, PortalSignInFailedError>> {
    const { portals, identities, verifier, store, secrets, clock } = this.deps;
    const portal = await portals.onAt(domain);
    if (portal.isNone()) return failed('NO_PORTAL');
    const { owner } = portal.unwrap();
    const identity = await portalIdentityOf(identities, secrets, owner);
    if (identity.isNone()) return failed('IDENTITY_NOT_CONFIGURED');
    const { config, print } = identity.unwrap();
    const verified = await verifier.verifyForPortal(token, config);
    if (verified.isErr()) return failed(verified.unwrapErr().reason);
    const { customer, nonce, jti, uselessFrom } = verified.unwrap();
    const [code, returnedAt] = [secrets.next(), clock.now()];
    const kept = await store.keepReturn({
      codeHash: secrets.digest(code),
      tokenKey: secrets.digest(JSON.stringify([owner.productId ?? owner.groupId, config.issuer, jti])),
      domain,
      nonce,
      identity: print,
      customer,
      returnedAt,
      expiresAt: after(returnedAt, PORTAL_RETURN_SECONDS),
      rememberedUntil: uselessFrom,
    });
    return kept ? Ok({ code }) : failed('TOKEN_REPLAYED');
  }
}

interface FinishDeps {
  readonly portals: CustomerPortals;
  readonly identities: PortalIdentityLookup;
  readonly resolver: Pick<ResolveContact, 'execute'>;
  readonly store: Pick<PortalSessionStore, 'takeReturn' | 'open'>;
  readonly secrets: PortalSecrets;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** «La visita tiene que terminar en el navegador que la empezó»: it takes the code of the return and the cookie of the beginning, and opens the session of the contact that the widget knows too. */
export class FinishPortalVisit {
  constructor(private readonly deps: FinishDeps) {}

  /** `secret` is for a cookie. A code is used up by whoever brings it, let in or not. */
  async execute({
    domain,
    code,
    visit: cookie,
  }: {
    readonly domain: string;
    readonly code: string;
    readonly visit: string | undefined;
  }): Promise<Result<{ readonly secret: string; readonly expiresAt: Date; readonly place: string | null }, PortalSignInFailedError>> {
    const { portals, identities, resolver, store, secrets, clock, ids } = this.deps;
    const now = clock.now();
    const portal = await portals.onAt(domain);
    if (portal.isNone()) return failed('NO_PORTAL');
    const taken = await store.takeReturn(secrets.digest(code), now);
    if (taken.isNone()) return failed('UNKNOWN_CODE');
    const { domain: returnedTo, nonce, identity: print, customer, returnedAt } = taken.unwrap();
    const visit = read(cookie);
    if (visit === undefined || returnedTo !== domain || nonceOf(secrets, domain, visit) !== nonce) return failed('ANOTHER_VISIT');
    if (visit.until * 1000 <= now.getTime()) return failed('VISIT_EXPIRED');
    const { owner, onSince } = portal.unwrap();
    const identity = await portalIdentityOf(identities, secrets, owner);
    if (identity.isNone() || identity.unwrap().print !== print || returnedAt < onSince) return failed('PORTAL_CHANGED');

    const actor: ActorRef = { type: 'SYSTEM', tenantId: identity.unwrap().tenantId, reason: 'contact-authentication' };
    const resolved = await resolver.execute({ actor, systemUser: systemUserOf(owner, customer) });
    if (resolved.isErr()) return failed(resolved.unwrapErr() instanceof InvalidContactDataError ? 'INVALID_CLAIMS' : 'CONTACT_BUSY');
    const [secret, expiresAt, contact] = [secrets.next(), after(now, PORTAL_SESSION_SECONDS), resolved.unwrap()];
    const followsCompanyId = companyScopeOf(customer, contact) ? contact.companyId : null;
    await store.open({ id: ids.next(), secretHash: secrets.digest(secret), domain, identity: print, ownerId: owner.productId ?? owner.groupId, contactId: contact.contactId, followsCompanyId, openedAt: now, expiresAt });
    return Ok({ secret, expiresAt, place: visit.place });
  }
}
