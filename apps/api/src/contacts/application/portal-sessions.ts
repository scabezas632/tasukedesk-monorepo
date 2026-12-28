import type { Clock } from '../../shared/kernel/clock.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { ContactRepository } from '../domain/contact.repository.js';
import { portalIdentityOf } from './portal-identity.js';
import type { PortalIdentityLookup } from './portal-identity.js';
import type { CustomerPortals } from './ports/customer-portals.js';
import type { CustomerIdentityOwner } from './ports/customer-token.verifier.js';
import type { PortalSession, PortalSessionStore } from './ports/portal-session.store.js';
import type { PortalSecrets, PortalTokens } from './ports/portal-tokens.js';

/** «Dura 8 horas, una jornada, y no se renueva sola.» */
export const PORTAL_SESSION_SECONDS = 8 * 60 * 60;
/** What a token of the page lives. Every request asks for its session besides, so ending it ends its tokens. */
export const PORTAL_TOKEN_SECONDS = 5 * 60;

interface Deps {
  readonly portals: CustomerPortals;
  readonly identities: PortalIdentityLookup;
  readonly store: Pick<PortalSessionStore, 'bySecret' | 'byId' | 'end' | 'endOf'>;
  readonly contacts: Pick<ContactRepository, 'findById'>;
  readonly tokens: PortalTokens;
  readonly secrets: Pick<PortalSecrets, 'digest'>;
  readonly clock: Clock;
}

/**
 * The sessions of the customers in the portals (ADR-0176 §5). One is good until it ends, while its portal is on without a break since it was opened and its product or its group signs its customers
 * with the same keys: both are asked every time, so turning a portal off or changing the keys ends every session at once.
 */
export class PortalSessions {
  constructor(private readonly deps: Deps) {}

  /** Whether what a cookie holds is a session of the portal in that domain. */
  async isOpen(domain: string, secret: string): Promise<boolean> {
    return (await this.sessionAt(domain, secret)).isSome();
  }

  /** The short token of the academy for that session, and how many seconds it lives. `None` when there is no session, or it ended. */
  async tokenFor(domain: string, secret: string): Promise<Option<{ readonly accessToken: string; readonly expiresIn: number }>> {
    const session = await this.sessionAt(domain, secret);
    if (session.isNone()) return None;
    const { id, expiresAt } = session.unwrap();
    const now = this.deps.clock.now().getTime();
    const expiresIn = Math.min(PORTAL_TOKEN_SECONDS, Math.ceil((expiresAt.getTime() - now) / 1000));
    return Some({ accessToken: await this.deps.tokens.issue(id, new Date(now + expiresIn * 1000)), expiresIn });
  }

  /** Whether a credential says that it is a token of the academy. It proves nothing: `customerOf` does. */
  isToken(credential: string): boolean {
    return this.deps.tokens.isOne(credential);
  }

  /** Whose a token of the academy is, for the academy of `owner` only. */
  async customerOf(token: string, owner: CustomerIdentityOwner): Promise<Option<{ readonly contactId: string; readonly companyScope: boolean }>> {
    const id = await this.deps.tokens.sessionOf(token);
    if (id.isNone()) return None;
    const found = await this.deps.store.byId(id.unwrap());
    if (found.isNone()) return None;
    const session = found.unwrap();
    const itsOwner = await this.ownerOf(session);
    if (itsOwner.isNone()) return None;
    const { productId, groupId } = itsOwner.unwrap();
    return productId === owner.productId && groupId === owner.groupId ? Some({ contactId: session.contactId, companyScope: await this.followsTheirCompany(session) }) : None;
  }

  /** «Salir»: in the portal, and not in the product. */
  async end(secret: string): Promise<void> {
    await this.deps.store.end(this.deps.secrets.digest(secret));
  }

  /**
   * ADR-0176 §5: once a product or a group signs its customers with other keys, or stops doing it, what the old ones opened is over for good: putting them back does not bring it back. Those opened
   * with the keys it has now stay, so nobody has to enter again when only the sites of its widget change.
   */
  async endOutdated(owner: CustomerIdentityOwner): Promise<void> {
    const now = await portalIdentityOf(this.deps.identities, this.deps.secrets, owner);
    await this.deps.store.endOf(owner.productId ?? owner.groupId, now.isSome() ? now.unwrap().print : null);
  }

  /** What the product said was of the company they had then. The contact may have moved since, by the widget or by hand, and nobody said that they follow the new one. */
  private async followsTheirCompany({ contactId, followsCompanyId }: PortalSession): Promise<boolean> {
    if (followsCompanyId === null) return false;
    const contact = await this.deps.contacts.findById(contactId);
    return contact.isSome() && contact.unwrap().companyId === followsCompanyId;
  }

  private async sessionAt(domain: string, secret: string): Promise<Option<PortalSession>> {
    const found = await this.deps.store.bySecret(this.deps.secrets.digest(secret));
    if (found.isNone() || found.unwrap().domain !== domain) return None;
    return (await this.ownerOf(found.unwrap())).isSome() ? found : None;
  }

  /** Whose portal a session is of, while it is good. */
  private async ownerOf({ domain, identity, openedAt, expiresAt }: PortalSession): Promise<Option<CustomerIdentityOwner>> {
    const { portals, identities, secrets, clock } = this.deps;
    if (expiresAt <= clock.now()) return None;
    const portal = await portals.onAt(domain);
    if (portal.isNone() || openedAt < portal.unwrap().onSince) return None;
    const { owner } = portal.unwrap();
    const now = await portalIdentityOf(identities, secrets, owner);
    return now.isSome() && now.unwrap().print === identity ? Some(owner) : None;
  }
}
