import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidContactDataError } from './contact.errors.js';
import { normalizeEmail } from './email.js';

/** Who a product says a person is: the product's own id for its user (the `sub` of its signed token), per product (ADR-0023). */
export interface ExternalIdentity {
  readonly productId: string;
  readonly externalUserId: string;
}

export interface ContactSnapshot {
  id: string;
  version: number;
  /** Personal data (`email`, `displayName`) is isolated in the stored document under `pii`: see `ContactDoc`. */
  email: string;
  displayName: string;
  companyId: string | null;
  identities: ExternalIdentity[];
}

export interface CreateContactInput {
  readonly email: string;
  readonly displayName: string;
  readonly companyId?: string | null;
  readonly identity?: ExternalIdentity;
}

export const CONTACT_CREATED = 'contacts.contact-created';
export const CONTACT_IDENTITY_LINKED = 'contacts.contact-identity-linked';
export const CONTACT_DETAILS_CHANGED = 'contacts.contact-details-changed';
export const CONTACT_COMPANY_CHANGED = 'contacts.contact-company-changed';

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

export function isValidExternalIdentity(identity: ExternalIdentity): boolean {
  const { productId, externalUserId } = identity;
  return isCanonicalUuid(productId) && externalUserId !== '' && externalUserId.length <= MAX_EXTERNAL_USER_ID && !CONTROL_OR_SEPARATOR.test(externalUserId);
}

/**
 * The requester of a ticket (docs/03). One person is one contact whichever way they arrive: by the signed token of a
 * product (an external identity per product), by e-mail, or both. Global like `Company`, so that the same person writing
 * to two products is the same contact. Uniqueness (one contact per address, one per external identity) is backed by
 * unique indexes, not by loading the others. EVERYTHING personal lives in `email`, `displayName` and the external user
 * ids; events carry ids only (golden rule 7), and the stored document keeps the personal fields apart so that a future
 * anonymizer can clear them in one place (Ley 21.719, Phase 4).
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
    const identities = input.identity === undefined ? [] : [{ productId: input.identity.productId, externalUserId: input.identity.externalUserId }];
    const contact = new Contact({ id: ctx.nextId(), version: 0, email, displayName, companyId, identities });
    contact.emit(CONTACT_CREATED, { companyId }, ctx);
    if (input.identity !== undefined) contact.emit(CONTACT_IDENTITY_LINKED, { productId: input.identity.productId }, ctx);
    return Ok(contact);
  }

  static fromSnapshot(snapshot: ContactSnapshot): Contact {
    return new Contact({ ...snapshot, identities: snapshot.identities.map((i) => ({ ...i })) });
  }

  get companyId(): string | null {
    return this.state.companyId;
  }

  get email(): string {
    return this.state.email;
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
    if (this.state.identities.length >= MAX_IDENTITIES) return Err(new InvalidContactDataError('identity'));
    this.state = { ...this.state, identities: [...this.state.identities, { productId: identity.productId, externalUserId: identity.externalUserId }] };
    this.emit(CONTACT_IDENTITY_LINKED, { productId: identity.productId }, ctx);
    return Ok(undefined);
  }

  /** Idempotent: details that are the same once normalized change nothing and record nothing. Nothing changes when either is invalid. */
  changeDetails(input: { readonly email?: string; readonly displayName?: string }, ctx: DomainContext): Result<{ changed: boolean }, InvalidContactDataError> {
    const email = input.email === undefined ? this.state.email : normalizeEmail(input.email);
    if (email === undefined) return Err(new InvalidContactDataError('email'));
    const displayName = input.displayName === undefined ? this.state.displayName : cleanDisplayName(input.displayName);
    if (displayName === undefined) return Err(new InvalidContactDataError('displayName'));
    if (email === this.state.email && displayName === this.state.displayName) return Ok({ changed: false });
    this.state = { ...this.state, email, displayName };
    this.emit(CONTACT_DETAILS_CHANGED, {}, ctx);
    return Ok({ changed: true });
  }

  /** Idempotent. `null` unlinks. The event carries both company ids, never their names. */
  changeCompany(companyId: string | null, ctx: DomainContext): Result<void, InvalidContactDataError> {
    if (companyId !== null && !isCanonicalUuid(companyId)) return Err(new InvalidContactDataError('companyId'));
    const from = this.state.companyId;
    if (from === companyId) return Ok(undefined);
    this.state = { ...this.state, companyId };
    this.emit(CONTACT_COMPANY_CHANGED, { from, to: companyId }, ctx);
    return Ok(undefined);
  }

  toSnapshot(): ContactSnapshot {
    return { ...this.state, version: this.version, identities: this.state.identities.map((i) => ({ ...i })) };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'Contact', id: this.id, productId: null }, { contactId: this.id, ...payload }, ctx));
  }
}
