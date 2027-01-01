import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { MS_PER_DAY } from '../../shared/kernel/zoned-time.js';
import { InvalidContactDataError } from './contact.errors.js';
import { emailDomainOf, normalizeEmail } from './email.js';

/** Who a product says a person is: the product's own id for its user (the `sub` of its signed token), per product (ADR-0023). */
export interface ExternalIdentity {
  readonly productId: string;
  readonly externalUserId: string;
}

/**
 * ADR-0116 §3: who a product GROUP says a person is: the group's own id for its user (the `sub` of a token signed with the group's keys). Kept apart from the product
 * identities: a group is no product, so it never makes a product know the contact (ADR-0057), and its unique index is its own.
 */
export interface GroupIdentity {
  readonly groupId: string;
  readonly externalUserId: string;
}

/** Why a reply to the contact bounced (ADR-0061 §6): a closed set, as the audit trail and the panel may keep it. Never the text of the report. */
export const ContactBounceCode = {
  UNKNOWN_RECIPIENT: 'UNKNOWN_RECIPIENT',
  MAILBOX_FULL: 'MAILBOX_FULL',
  MAILBOX_UNAVAILABLE: 'MAILBOX_UNAVAILABLE',
  REJECTED: 'REJECTED',
  OTHER: 'OTHER',
} as const;
export type ContactBounceCode = (typeof ContactBounceCode)[keyof typeof ContactBounceCode];
export const CONTACT_BOUNCE_CODES: readonly ContactBounceCode[] = Object.freeze(Object.values(ContactBounceCode));

/**
 * ADR-0092 §1: why the company of a contact changed, one code per route (a code, never personal data). `COMPANY_CLAIM`: the `company` claim of a product's
 * token; `EMAIL_DOMAIN`: the contact resolution found the company by the domain of the address (ADR-0032, step 3); `CONTACT_LINK`: an admin linked or
 * unlinked the contact (the contact route); `TICKET_LINK`: the link made from a ticket (ADR-0041); `DOMAIN_ADDED`: the domain of the address was added to
 * a company, the only one whose tickets follow the contact (ADR-0092 §2).
 */
export const ContactCompanyChangeReason = {
  COMPANY_CLAIM: 'COMPANY_CLAIM',
  EMAIL_DOMAIN: 'EMAIL_DOMAIN',
  CONTACT_LINK: 'CONTACT_LINK',
  TICKET_LINK: 'TICKET_LINK',
  DOMAIN_ADDED: 'DOMAIN_ADDED',
} as const;
export type ContactCompanyChangeReason = (typeof ContactCompanyChangeReason)[keyof typeof ContactCompanyChangeReason];

/** ADR-0092 §1: the schemaVersion of `contacts.contact-company-changed` that carries its `reason`. */
const COMPANY_CHANGED_SCHEMA_VERSION = 2;

/** ADR-0061 §8: a reply to the contact's current address bounced. `email` is the address flagged (personal data: stored under `pii`), `at` when the bounce was recorded. */
export interface BouncedAddress {
  readonly email: string;
  readonly code: ContactBounceCode;
  readonly at: Date;
}

export interface ContactSnapshot {
  id: string;
  version: number;
  /** Personal data (`email`, `displayName`) is isolated in the stored document under `pii`: see `ContactDoc`. */
  email: string;
  displayName: string;
  companyId: string | null;
  identities: ExternalIdentity[];
  /** ADR-0116 §3: the identities of the contact at product groups; a contact stored before groups has none. */
  groupIdentities: GroupIdentity[];
  bouncedAddress: BouncedAddress | null;
  /**
   * When bounces were last settled: the flag was cleared, or an authenticated e-mail confirmed the current address even with no flag. A bounce recorded at
   * or before it never flags (a late or redelivered event, or one processed after the e-mail that proved the address works).
   */
  bounceClearedAt: Date | null;
  /** ADR-0191 §6: when they last wrote or came in, to the day; `null` for one stored before it was kept. Who did nothing for long and has no tickets is deleted. */
  lastActivityAt: Date | null;
  /** ADR-0191 §5: since when nobody uses their data, because they asked for it; `null` for everybody else. */
  frozenAt: Date | null;
}

export interface CreateContactInput {
  readonly email: string;
  readonly displayName: string;
  readonly companyId?: string | null;
  readonly identity?: ExternalIdentity;
  /** ADR-0116 §3: the identity of a customer who first came through a group's widget. */
  readonly groupIdentity?: GroupIdentity;
}

export const CONTACT_CREATED = 'contacts.contact-created';
export const CONTACT_IDENTITY_LINKED = 'contacts.contact-identity-linked';
/** ADR-0116 §3: a group identity has an event of its own; a group is no product that knows the contact (ADR-0057). */
export const CONTACT_GROUP_IDENTITY_LINKED = 'contacts.contact-group-identity-linked';
export const CONTACT_DETAILS_CHANGED = 'contacts.contact-details-changed';
export const CONTACT_COMPANY_CHANGED = 'contacts.contact-company-changed';
export const CONTACT_ADDRESS_BOUNCED = 'contacts.contact-address-bounced';
export const CONTACT_ADDRESS_BOUNCE_CLEARED = 'contacts.contact-address-bounce-cleared';
/** ADR-0191 §5: the privacy officer froze the data of the contact, or stopped freezing them. */
export const CONTACT_FROZEN = 'contacts.contact-frozen';
export const CONTACT_UNFROZEN = 'contacts.contact-unfrozen';

const MAX_NAME = 200;
const MAX_IDENTITIES = 20;
const MAX_EXTERNAL_USER_ID = 255;
/** Control characters (Cc) and Unicode's line and paragraph separators (Zl, Zp: U+2028, U+2029): none is a character of a name, all of them break a line. */
const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/** A name as it is kept and measured: no surrounding blanks, in one Unicode form. `undefined` when it cannot be a display name. */
export function cleanDisplayName(raw: string): string | undefined {
  const name = raw.trim().normalize('NFC');
  return name === '' || name.length > MAX_NAME || CONTROL_OR_SEPARATOR.test(name) ? undefined : name; // a line break would travel into message headers
}

const isValidExternalUserId = (externalUserId: string): boolean => externalUserId !== '' && externalUserId.length <= MAX_EXTERNAL_USER_ID && !CONTROL_OR_SEPARATOR.test(externalUserId);

export function isValidExternalIdentity(identity: ExternalIdentity): boolean {
  return isCanonicalUuid(identity.productId) && isValidExternalUserId(identity.externalUserId);
}

/** ADR-0116 §3: the same rules as a product identity, for the identity at a group. */
export function isValidGroupIdentity(identity: GroupIdentity): boolean {
  return isCanonicalUuid(identity.groupId) && isValidExternalUserId(identity.externalUserId);
}

/**
 * The requester of a ticket (docs/03). One person is one contact whichever way they arrive: by the signed token of a
 * product (an external identity per product), by e-mail, or both. Global like `Company`, so that the same person writing
 * to two products is the same contact. Uniqueness (one contact per address, one per external identity) is backed by
 * unique indexes, not by loading the others. EVERYTHING personal lives in `email`, `displayName` and the external user
 * ids; events carry ids only (golden rule 7), and the stored document keeps the personal fields apart. An
 * erasure deletes the contact (ADR-0191 §4).
 */
export class Contact extends AggregateRoot<string> {
  private constructor(private state: ContactSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateContactInput, ctx: DomainContext): Result<Contact, InvalidContactDataError> {
    const email = normalizeEmail(input.email);
    if (email === undefined) return Err(new InvalidContactDataError('email'));
    const displayName = cleanDisplayName(input.displayName);
    if (displayName === undefined) return Err(new InvalidContactDataError('displayName'));
    const companyId = input.companyId ?? null;
    if (companyId !== null && !isCanonicalUuid(companyId)) return Err(new InvalidContactDataError('companyId'));
    if (input.identity !== undefined && !isValidExternalIdentity(input.identity)) return Err(new InvalidContactDataError('identity'));
    if (input.groupIdentity !== undefined && !isValidGroupIdentity(input.groupIdentity)) return Err(new InvalidContactDataError('identity'));
    const identities = input.identity === undefined ? [] : [{ productId: input.identity.productId, externalUserId: input.identity.externalUserId }];
    const groupIdentities = input.groupIdentity === undefined ? [] : [{ groupId: input.groupIdentity.groupId, externalUserId: input.groupIdentity.externalUserId }];
    const contact = new Contact({ id: ctx.nextId(), version: 0, email, displayName, companyId, identities, groupIdentities, bouncedAddress: null, bounceClearedAt: null, lastActivityAt: ctx.now, frozenAt: null });
    contact.emit(CONTACT_CREATED, { companyId }, ctx);
    if (input.identity !== undefined) contact.emit(CONTACT_IDENTITY_LINKED, { productId: input.identity.productId }, ctx);
    if (input.groupIdentity !== undefined) contact.emit(CONTACT_GROUP_IDENTITY_LINKED, { groupId: input.groupIdentity.groupId }, ctx);
    return Ok(contact);
  }

  /** `groupIdentities` and `frozenAt` may be left out: a contact stored before ADR-0116 has no such identity, and one of before ADR-0191 §5 is not frozen. */
  static fromSnapshot(snapshot: Omit<ContactSnapshot, 'groupIdentities' | 'frozenAt'> & { readonly groupIdentities?: readonly GroupIdentity[]; readonly frozenAt?: Date | null }): Contact {
    return new Contact({ ...snapshot, frozenAt: snapshot.frozenAt ?? null, identities: snapshot.identities.map((i) => ({ ...i })), groupIdentities: (snapshot.groupIdentities ?? []).map((i) => ({ ...i })) });
  }

  get companyId(): string | null {
    return this.state.companyId;
  }

  get email(): string {
    return this.state.email;
  }

  /** ADR-0092 §1: the normalized domain of the address, derived from it (never stored apart in the aggregate). Personal data, like the address. */
  get emailDomain(): string | null {
    return emailDomainOf(this.state.email) ?? null;
  }

  get bouncedAddress(): BouncedAddress | null {
    return this.state.bouncedAddress;
  }

  hasIdentity(identity: ExternalIdentity): boolean {
    return this.state.identities.some((i) => i.productId === identity.productId && i.externalUserId === identity.externalUserId);
  }

  /** Whether any external identity of the contact belongs to the product: how a product admin comes to know a contact. */
  isKnownIn(productId: string): boolean {
    return this.state.identities.some((i) => i.productId === productId);
  }

  /**
   * Idempotent. Whether ANOTHER contact has the identity is the repository's call: its unique index decides. One person
   * can hold several accounts of a product, so a second identity of a product is allowed.
   */
  linkIdentity(identity: ExternalIdentity, ctx: DomainContext): Result<void, InvalidContactDataError> {
    if (!isValidExternalIdentity(identity)) return Err(new InvalidContactDataError('identity'));
    if (this.hasIdentity(identity)) return Ok(undefined);
    if (this.identityCount() >= MAX_IDENTITIES) return Err(new InvalidContactDataError('identity'));
    this.state = { ...this.state, identities: [...this.state.identities, { productId: identity.productId, externalUserId: identity.externalUserId }] };
    this.emit(CONTACT_IDENTITY_LINKED, { productId: identity.productId }, ctx);
    return Ok(undefined);
  }

  hasGroupIdentity(identity: GroupIdentity): boolean {
    return this.state.groupIdentities.some((i) => i.groupId === identity.groupId && i.externalUserId === identity.externalUserId);
  }

  /**
   * ADR-0116 §3: remembers the contact's identity at a group, as `linkIdentity` does for a product, and against the same total of identities. Idempotent. It records
   * `contacts.contact-group-identity-linked` (ids only), not `contacts.contact-identity-linked`, which names a product (the products that know a contact, ADR-0057).
   */
  linkGroupIdentity(identity: GroupIdentity, ctx: DomainContext): Result<void, InvalidContactDataError> {
    if (!isValidGroupIdentity(identity)) return Err(new InvalidContactDataError('identity'));
    if (this.hasGroupIdentity(identity)) return Ok(undefined);
    if (this.identityCount() >= MAX_IDENTITIES) return Err(new InvalidContactDataError('identity'));
    this.state = { ...this.state, groupIdentities: [...this.state.groupIdentities, { groupId: identity.groupId, externalUserId: identity.externalUserId }] };
    this.emit(CONTACT_GROUP_IDENTITY_LINKED, { groupId: identity.groupId }, ctx);
    return Ok(undefined);
  }

  private identityCount(): number {
    return this.state.identities.length + this.state.groupIdentities.length;
  }

  /** Idempotent: details that are the same once normalized change nothing and record nothing. Nothing changes when either is invalid. */
  changeDetails(input: { readonly email?: string; readonly displayName?: string }, ctx: DomainContext): Result<{ changed: boolean }, InvalidContactDataError> {
    const email = input.email === undefined ? this.state.email : normalizeEmail(input.email);
    if (email === undefined) return Err(new InvalidContactDataError('email'));
    const displayName = input.displayName === undefined ? this.state.displayName : cleanDisplayName(input.displayName);
    if (displayName === undefined) return Err(new InvalidContactDataError('displayName'));
    if (email === this.state.email && displayName === this.state.displayName) return Ok({ changed: false });
    const emailChanged = email !== this.state.email;
    this.state = { ...this.state, email, displayName };
    this.emit(CONTACT_DETAILS_CHANGED, {}, ctx);
    if (emailChanged) this.clearBouncedAddress(ctx); // ADR-0061 §8: the flag was about the old address
    return Ok({ changed: true });
  }

  /** Idempotent. `null` unlinks. The event carries both company ids, never their names, and the `reason` of the route (ADR-0092 §1). */
  changeCompany(companyId: string | null, reason: ContactCompanyChangeReason, ctx: DomainContext): Result<void, InvalidContactDataError> {
    if (companyId !== null && !isCanonicalUuid(companyId)) return Err(new InvalidContactDataError('companyId'));
    const from = this.state.companyId;
    if (from === companyId) return Ok(undefined);
    this.state = { ...this.state, companyId };
    this.emit(CONTACT_COMPANY_CHANGED, { from, to: companyId, reason }, ctx, COMPANY_CHANGED_SCHEMA_VERSION);
    return Ok(undefined);
  }

  /**
   * ADR-0061 §8: a reply to `email` bounced at `at`. Flags only the CURRENT address (a bounce of an old one says nothing of the new one), and only a bounce newer
   * than both the flag it has and its last clearing: a redelivered, late or older bounce changes nothing and records nothing.
   */
  flagBouncedAddress(bounce: BouncedAddress, ctx: DomainContext): { flagged: boolean } {
    if (normalizeEmail(bounce.email) !== this.state.email) return { flagged: false };
    const settled = [this.state.bouncedAddress?.at, this.state.bounceClearedAt ?? undefined];
    if (settled.some((at) => at !== undefined && bounce.at <= at)) return { flagged: false };
    this.state = { ...this.state, bouncedAddress: { email: this.state.email, code: bounce.code, at: new Date(bounce.at) } };
    this.emit(CONTACT_ADDRESS_BOUNCED, { reason: bounce.code }, ctx);
    return { flagged: true };
  }

  /**
   * ADR-0061 §8: an authenticated e-mail from `email` proved the address receives mail. For the CURRENT address it clears the flag (`clearBouncedAddress`)
   * or, with no flag, only advances `bounceClearedAt` to now, recording no event: a bounce from before the e-mail whose event is processed after it never
   * flags. `changed` tells the caller whether there is anything to save; another address or the same instant changes nothing.
   */
  confirmAddress(email: string, ctx: DomainContext): { changed: boolean } {
    if (normalizeEmail(email) !== this.state.email) return { changed: false };
    if (this.state.bouncedAddress !== null) {
      this.clearBouncedAddress(ctx);
      return { changed: true };
    }
    if (this.state.bounceClearedAt !== null && ctx.now <= this.state.bounceClearedAt) return { changed: false };
    this.state = { ...this.state, bounceClearedAt: ctx.now };
    return { changed: true };
  }

  /** ADR-0061 §8: the address proved to work (an authenticated e-mail from it) or is no longer the contact's. Idempotent: no flag, nothing recorded. */
  clearBouncedAddress(ctx: DomainContext): void {
    const flag = this.state.bouncedAddress;
    if (flag === null) return;
    this.state = { ...this.state, bouncedAddress: null, bounceClearedAt: ctx.now };
    this.emit(CONTACT_ADDRESS_BOUNCE_CLEARED, { reason: flag.code }, ctx);
  }

  /** They wrote or came in. Noted at most once a day: it runs on every request of a customer. */
  seen(ctx: DomainContext): { changed: boolean } {
    const { lastActivityAt } = this.state;
    if (lastActivityAt !== null && ctx.now.getTime() - lastActivityAt.getTime() < MS_PER_DAY) return { changed: false };
    this.state = { ...this.state, lastActivityAt: ctx.now };
    return { changed: true };
  }

  get frozen(): boolean {
    return this.state.frozenAt !== null;
  }

  /** ADR-0191 §5. Idempotent: it stays frozen since the first time. */
  freeze(ctx: DomainContext): { changed: boolean } {
    if (this.frozen) return { changed: false };
    this.state = { ...this.state, frozenAt: ctx.now };
    this.emit(CONTACT_FROZEN, {}, ctx);
    return { changed: true };
  }

  unfreeze(ctx: DomainContext): { changed: boolean } {
    if (!this.frozen) return { changed: false };
    this.state = { ...this.state, frozenAt: null };
    this.emit(CONTACT_UNFROZEN, {}, ctx);
    return { changed: true };
  }

  toSnapshot(): ContactSnapshot {
    return { ...this.state, version: this.version, identities: this.state.identities.map((i) => ({ ...i })), groupIdentities: this.state.groupIdentities.map((i) => ({ ...i })) };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext, schemaVersion?: number): void {
    this.record(eventOf(type, { type: 'Contact', id: this.id, productId: null }, { contactId: this.id, ...payload }, ctx, schemaVersion));
  }
}
