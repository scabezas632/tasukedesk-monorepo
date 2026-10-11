import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { parseSignatureTemplate } from '../../shared/kernel/reply-signature.js';
import { DEFAULT_REPLY_SETTINGS, isCustomerLanguage, isSenderNameOption, isUndoWindowSeconds } from '../../shared/kernel/reply-settings.js';
import type { ReplySettings } from '../../shared/kernel/reply-settings.js';
import { parseCustomerIdentity } from './customer-identity.js';
import type { CustomerIdentity, CustomerIdentityInput, CustomerPublicKey } from './customer-identity.js';
import { InvalidCustomerIdentityError, InvalidProductDataError, InvalidReplySettingsError } from './product.errors.js';

export interface ProductSnapshot {
  id: string;
  version: number;
  name: string;
  /** Immutable and unique (ADR-0018): the `IBU` of a ticket number `IBU-1042`. */
  prefix: string;
  active: boolean;
  /** How the product proves who its customers are (ADR-0023). `null` until a PRODUCT_ADMIN configures it: no customer token is accepted before. */
  customerIdentity: StoredCustomerIdentity | null;
  /** How its replies to the customer leave (ADR-0048 §8). `null` until a PRODUCT_ADMIN configures them: `DEFAULT_REPLY_SETTINGS` apply. Configuration, not personal data. */
  replySettings: ReplySettings | null;
}

/** The customer identity as the product keeps it: one key source (a key set URL, or the keys themselves, ADR-0023) and the algorithms. */
export interface StoredCustomerIdentity {
  issuer: string;
  jwksUri: string | null;
  publicKeys: CustomerPublicKey[];
  algorithms: string[];
  /** ADR-0044: the origins whose pages may call the customer routes for this product. */
  allowedOrigins: string[];
}

const copyIdentity = (identity: StoredCustomerIdentity | null): StoredCustomerIdentity | null =>
  identity === null ? null : { ...identity, publicKeys: identity.publicKeys.map((key) => ({ ...key })), algorithms: [...identity.algorithms], allowedOrigins: [...identity.allowedOrigins] };

export interface CreateProductInput {
  readonly name: string;
  readonly prefix: string;
}

export const PRODUCT_CREATED = 'products.product-created';
export const CUSTOMER_IDENTITY_CONFIGURED = 'products.customer-identity-configured';
export const REPLY_SETTINGS_CONFIGURED = 'products.reply-settings-configured';

/** Kept for tickets that have no product yet (triage, ADR-0018): no product may take it. */
export const RESERVED_PREFIX = 'TRI';

const PREFIX = /^[A-Z]{2,5}$/;
const MAX_NAME = 100;

/**
 * A product of the help desk (ADR-0017). Teams are their own aggregate (`Team`, which references the product), so the
 * rule "a product takes tickets once it has its level-1 team" (ADR-0020, ADR-0025) is answered by `canOpenTickets`
 * from what the caller knows about the teams. The prefix never changes: there is no way to edit it. The customer identity
 * (ADR-0023) is configuration of the product: replacing it is allowed any time and the change is recorded without its content.
 */
export class Product extends AggregateRoot<string> {
  private constructor(private state: ProductSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateProductInput, ctx: DomainContext): Result<Product, InvalidProductDataError> {
    const name = input.name.trim().normalize('NFC');
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidProductDataError('name'));
    if (!PREFIX.test(input.prefix) || input.prefix === RESERVED_PREFIX) return Err(new InvalidProductDataError('prefix'));
    const product = new Product({ id: ctx.nextId(), version: 0, name, prefix: input.prefix, active: true, customerIdentity: null, replySettings: null });
    product.record(eventOf(PRODUCT_CREATED, { type: 'Product', id: product.id, productId: product.id }, { productId: product.id, prefix: input.prefix }, ctx));
    return Ok(product);
  }

  /** `replySettings` may be left out: a product that never configured them (and the stores and fixtures of before ADR-0048) use the defaults. */
  static fromSnapshot(snapshot: Omit<ProductSnapshot, 'replySettings'> & { readonly replySettings?: ReplySettings | null }): Product {
    return new Product({ ...snapshot, customerIdentity: copyIdentity(snapshot.customerIdentity), replySettings: snapshot.replySettings === null || snapshot.replySettings === undefined ? null : { ...snapshot.replySettings } });
  }

  /** An inactive product takes no tickets and authenticates no customers. */
  get active(): boolean {
    return this.state.active;
  }

  /** ADR-0020: an inactive product, or one without its level-1 team, rejects `OpenTicket` and `TriageTicket`. */
  canOpenTickets(hasHelpDesk: boolean): boolean {
    return this.state.active && hasHelpDesk;
  }

  /** How the replies of the product leave (ADR-0048 §8); the defaults until a PRODUCT_ADMIN configures them. */
  get replySettings(): ReplySettings {
    return { ...(this.state.replySettings ?? DEFAULT_REPLY_SETTINGS) };
  }

  /**
   * ADR-0008, ADR-0048 §8: the undo window (whole seconds, 0 to 60), the sender name option, the signature (only the smart fields, never the agent's
   * e-mail; trimmed and NFC, empty is none) and the customer's language. All or nothing: a field it refuses changes nothing. Idempotent; the event says
   * that they changed, never what they are.
   */
  configureReplySettings(input: ReplySettings, ctx: DomainContext): Result<void, InvalidReplySettingsError> {
    if (!isUndoWindowSeconds(input.undoWindowSeconds)) return Err(new InvalidReplySettingsError('undoWindowSeconds'));
    if (!isSenderNameOption(input.senderName)) return Err(new InvalidReplySettingsError('senderName'));
    if (!isCustomerLanguage(input.customerLanguage)) return Err(new InvalidReplySettingsError('customerLanguage'));
    const signature = parseSignatureTemplate(input.signature ?? '');
    if (signature.isErr()) return Err(new InvalidReplySettingsError('signature', signature.unwrapErr()));
    const next: ReplySettings = { undoWindowSeconds: input.undoWindowSeconds, senderName: input.senderName, signature: signature.unwrap(), customerLanguage: input.customerLanguage };
    if (JSON.stringify(this.replySettings) === JSON.stringify(next) && this.state.replySettings !== null) return Ok(undefined);
    this.state = { ...this.state, replySettings: next };
    this.record(eventOf(REPLY_SETTINGS_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  get customerIdentity(): CustomerIdentity | null {
    return copyIdentity(this.state.customerIdentity);
  }

  /**
   * ADR-0023. Idempotent: the same configuration changes nothing and records nothing. The event says that it changed, never
   * what it is. Whether ANOTHER product already uses the issuer is the repository's call: its unique index decides.
   */
  configureCustomerIdentity(input: CustomerIdentityInput, ctx: DomainContext): Result<void, InvalidCustomerIdentityError> {
    const parsed = parseCustomerIdentity(input);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    const stored: StoredCustomerIdentity = {
      issuer: next.issuer,
      jwksUri: next.jwksUri,
      publicKeys: next.publicKeys.map((key) => ({ ...key })),
      algorithms: [...next.algorithms],
      allowedOrigins: [...next.allowedOrigins],
    };
    // Both are in their normalized form (the parser builds every key member by member, in one order), so equal text is the same configuration.
    if (JSON.stringify(this.state.customerIdentity) === JSON.stringify(stored)) return Ok(undefined);
    this.state = { ...this.state, customerIdentity: stored };
    this.record(eventOf(CUSTOMER_IDENTITY_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): ProductSnapshot {
    return { ...this.state, version: this.version, customerIdentity: copyIdentity(this.state.customerIdentity), replySettings: this.state.replySettings === null ? null : { ...this.state.replySettings } };
  }
}
