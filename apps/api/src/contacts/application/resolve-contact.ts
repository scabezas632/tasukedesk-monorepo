import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import { Contact, ContactCompanyChangeReason, cleanDisplayName, isValidExternalIdentity, isValidGroupIdentity } from '../domain/contact.js';
import type { ExternalIdentity, GroupIdentity } from '../domain/contact.js';
import { ContactAlreadyExistsError, InvalidContactDataError } from '../domain/contact.errors.js';
import type { ContactRepository } from '../domain/contact.repository.js';
import { emailDomainOf, normalizeEmail } from '../domain/email.js';
import type { FreeEmailProviders } from '../domain/free-email-providers.js';

/**
 * The claims of a product's (or, ADR-0116 §3, a product group's) signed customer token, already verified (ADR-0023). Personal data: it only reaches the aggregate.
 * Exactly one of `productId` and `groupId` says whose token it was.
 */
export type SystemUserClaims = SystemUserClaimsOf<{ readonly productId: string; readonly groupId?: never }> | SystemUserClaimsOf<{ readonly groupId: string; readonly productId?: never }>;

type SystemUserClaimsOf<Issuer> = Issuer & {
  /** The `sub` of the token: the product's (or group's) own id for its user. */
  readonly externalUserId: string;
  readonly email: string;
  readonly displayName: string;
  /** The optional `company` claim. It is matched against the NAME of an existing company; a claim never creates one. */
  readonly companyName?: string;
};

export interface ResolveContactCommand {
  /** Who runs it: the authentication of a customer token, an e-mail adapter, the API. Stamped on every event. */
  readonly actor: ActorRef;
  /** Step 1 of the chain: a user the product identified with its signed token. */
  readonly systemUser?: SystemUserClaims;
  /** The e-mail channel and the API: an address and, when the sender gave one, a name. Used when there is no `systemUser`. */
  readonly email?: string;
  readonly displayName?: string;
  /**
   * The e-mail channel: the sender's domain authenticated the From address (ADR-0048 §4). Proof the address receives mail, so it clears a bounced-address flag of
   * that address and, with no flag, records the confirmation so a bounce from before it that is processed later flags nothing (ADR-0061 §8). Anybody can write any address in From, so an unauthenticated e-mail never does.
   */
  readonly senderAuthenticated?: boolean;
  readonly correlationId?: string;
}

export interface ResolvedContact {
  readonly contactId: string;
  readonly companyId: string | null;
  /** Whether this resolution created the contact. */
  readonly created: boolean;
  /** The claims name a company that nobody registered: `companyId` is the one the contact had, or that of its domain, and not the one its product speaks of. */
  readonly claimedCompanyUnknown?: true;
}

export type ResolveContactError = InvalidContactDataError | ConcurrencyError | ContactAlreadyExistsError;

const orUndefined = <T>(option: Option<T>): T | undefined => (option.isSome() ? option.unwrap() : undefined);

/** A write that lost to a concurrent one: another resolution created or changed the same contact first. */
const lostRace = (error: unknown): boolean => error instanceof ContactAlreadyExistsError || error instanceof ConcurrencyError;

/**
 * The ContactResolver chain of docs/03 and ADR-0023, as one application service that answers the id of the contact (and of
 * its company) and creates or updates it when needed:
 *
 *   1. the system user the product identified by its signed token, by `(productId, externalUserId)`, or the group (ADR-0116 §3), by `(groupId, externalUserId)`;
 *   2. the contact already known by e-mail address (a token for an address a contact already has links the identity to it);
 *   3. the company that owns the domain of the address, free mailbox providers excluded;
 *   4. otherwise a contact without a company, linkable later.
 *
 * Rules that keep it safe: only the claims of a token update a contact (a name in a mail header is not to be trusted); a
 * token never moves an address that another contact holds (no merging of two people); a claim never creates a company; and a
 * company already linked is never replaced by the domain, only by the claim. A resolution that finds nothing to change
 * writes nothing but the last activity, once a day (ADR-0191 §6): it runs on every authenticated request of a customer.
 *
 * Idempotent under concurrency: the unique indexes of the address and of the identity let one of two concurrent creations
 * win. Two ways the loser learns it, and both end in a re-read that finds the winner. Usually MongoDB answers the insert
 * of a key the winner committed after the loser's snapshot with a transient write conflict, and the driver re-runs the
 * whole callback. When the duplicate comes back as an error instead (`ContactAlreadyExistsError`, or a stale version),
 * the transaction is already aborted (MongoDB cannot continue after a duplicate key), so the work is rolled back and
 * resolved ONCE MORE in a new unit of work. That second run needs this service to be the outermost unit of work; inside a
 * caller's transaction the abort makes the driver re-run the caller's callback instead. A conflict that persists is handed
 * back as the error, so the caller can retry.
 */
export class ResolveContact {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly companies: CompanyRepository,
    private readonly freeProviders: FreeEmailProviders,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
  ) {}

  async execute(command: ResolveContactCommand): Promise<Result<ResolvedContact, ResolveContactError>> {
    const first = await this.unitOfWork.run(() => this.resolveOnce(command));
    if (first.isOk() || !lostRace(first.unwrapErr())) return first;
    return this.unitOfWork.run(() => this.resolveOnce(command));
  }

  // The callback may run again (the race above, or a transient transaction error): everything is built per attempt.
  private async resolveOnce(command: ResolveContactCommand): Promise<Result<ResolvedContact, ResolveContactError>> {
    const claims = command.systemUser;
    const email = normalizeEmail(claims?.email ?? command.email ?? '');
    if (email === undefined) return Err(new InvalidContactDataError('email'));
    let identity: ExternalIdentity | undefined;
    let groupIdentity: GroupIdentity | undefined;
    if (claims?.groupId !== undefined) {
      groupIdentity = { groupId: canonicalUuid(claims.groupId) ?? claims.groupId, externalUserId: claims.externalUserId };
      if (!isValidGroupIdentity(groupIdentity)) return Err(new InvalidContactDataError('identity'));
    } else if (claims?.productId !== undefined) {
      identity = { productId: canonicalUuid(claims.productId) ?? claims.productId, externalUserId: claims.externalUserId };
      if (!isValidExternalIdentity(identity)) return Err(new InvalidContactDataError('identity'));
    }
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });

    let contact: Contact | undefined;
    if (identity !== undefined) contact = orUndefined(await this.contacts.findByIdentity(identity)); // step 1
    if (groupIdentity !== undefined) contact = orUndefined(await this.contacts.findByGroupIdentity(groupIdentity)); // step 1, for a group's widget (ADR-0116 §3)
    if (contact === undefined) {
      contact = orUndefined(await this.contacts.findByEmail(email)); // step 2
      if (contact !== undefined && groupIdentity !== undefined) {
        const linked = contact.linkGroupIdentity(groupIdentity, ctx); // as for a product's identity below: a convenience that never refuses a sign in
        if (linked.isErr()) this.logger.warn('contact_identity_link_skipped', { code: linked.unwrapErr().code, field: linked.unwrapErr().field, contactId: contact.id, groupId: groupIdentity.groupId });
      }
      if (contact !== undefined && identity !== undefined) {
        // Remembering the identity is a convenience: the address finds this contact the same way next time. The only way to fail
        // is a contact that already holds the most identities it may (the identity itself was validated above), and that is no
        // reason to refuse a person the address identifies, so the sign in goes on and nothing is recorded on the contact. It is
        // logged, though, by id and code: a person with that many accounts is worth knowing about.
        const linked = contact.linkIdentity(identity, ctx);
        if (linked.isErr()) {
          const failure = linked.unwrapErr();
          this.logger.warn('contact_identity_link_skipped', { code: failure.code, field: failure.field, contactId: contact.id, productId: identity.productId });
        }
      }
    }
    const claimedCompany = claims?.companyName === undefined ? undefined : await this.companyNamed(claims.companyName);
    const unknown = claims?.companyName !== undefined && claimedCompany === undefined ? { claimedCompanyUnknown: true as const } : {};

    if (contact !== undefined) {
      if (claims !== undefined) {
        const refreshed = await this.refresh(contact, claims, email, ctx);
        if (refreshed.isErr()) return refreshed;
      }
      // The claim decides the company; the domain only fills a gap (step 3 for a contact that has none yet), and not while their data are frozen (ADR-0191 §5).
      const companyId = claimedCompany ?? (contact.companyId === null && !contact.frozen ? await this.companyOwning(email) : undefined);
      if (companyId !== undefined) {
        const changed = contact.changeCompany(companyId, claimedCompany === undefined ? ContactCompanyChangeReason.EMAIL_DOMAIN : ContactCompanyChangeReason.COMPANY_CLAIM, ctx);
        if (changed.isErr()) return changed;
      }
      // One save per authenticated e-mail: the confirmation advances even with no flag, since a bounce event may still be on its way (ADR-0061 §8).
      const confirmed = command.senderAuthenticated === true && contact.confirmAddress(email, ctx).changed;
      const seen = contact.seen(ctx).changed;
      if (confirmed || seen || contact.peekEvents().length > 0) {
        const saved = await this.contacts.save(contact);
        if (saved.isErr()) return saved;
      }
      return Ok({ contactId: contact.id, companyId: contact.companyId, created: false, ...unknown });
    }

    const companyId = claimedCompany ?? (await this.companyOwning(email)) ?? null; // steps 3 and 4
    const displayName = claims?.displayName ?? cleanDisplayName(command.displayName ?? '') ?? email.split('@')[0] ?? email;
    const created = Contact.create({ email, displayName, companyId, ...(identity === undefined ? {} : { identity }), ...(groupIdentity === undefined ? {} : { groupIdentity }) }, ctx);
    if (created.isErr()) return created;
    const newContact = created.unwrap();
    const saved = await this.contacts.save(newContact);
    if (saved.isErr()) return saved;
    return Ok({ contactId: newContact.id, companyId, created: true, ...unknown });
  }

  /** The claims of a token are the product's word on its user: they update the name and the address, unless the address is another contact's. */
  private async refresh(contact: Contact, claims: SystemUserClaims, email: string, ctx: Parameters<Contact['changeDetails']>[1]): Promise<Result<void, InvalidContactDataError>> {
    let newEmail: string | undefined;
    if (email !== contact.email) {
      const holder = await this.contacts.findByEmail(email);
      if (holder.isNone() || holder.unwrap().id === contact.id) newEmail = email; // otherwise keep ours: two people are never merged by a claim
    }
    const changed = contact.changeDetails({ displayName: claims.displayName, ...(newEmail === undefined ? {} : { email: newEmail }) }, ctx);
    return changed.isErr() ? changed : Ok(undefined);
  }

  private async companyNamed(name: string): Promise<string | undefined> {
    return orUndefined(await this.companies.findByName(name))?.id;
  }

  /** Step 3: the company that owns the domain of the address. A free mailbox provider identifies nobody. */
  private async companyOwning(email: string): Promise<string | undefined> {
    const domain = emailDomainOf(email);
    if (domain === undefined || this.freeProviders.has(domain)) return undefined;
    return orUndefined(await this.companies.findByDomain(domain))?.id;
  }
}
