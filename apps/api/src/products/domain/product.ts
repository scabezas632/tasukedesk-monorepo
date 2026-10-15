import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { parseSignatureTemplate } from '../../shared/kernel/reply-signature.js';
import { DEFAULT_REPLY_SETTINGS, isCustomerLanguage, isSenderNameOption, isUndoWindowSeconds } from '../../shared/kernel/reply-settings.js';
import type { ReplySettings } from '../../shared/kernel/reply-settings.js';
import { DEFAULT_ACKNOWLEDGEMENT_SETTINGS, parseAcknowledgementTemplate } from '../../shared/kernel/acknowledgement-template.js';
import type { AcknowledgementSettings } from '../../shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_SETTINGS, parseEscalationNoticeTemplate } from '../../shared/kernel/escalation-notice-template.js';
import type { EscalationNoticeSettings } from '../../shared/kernel/escalation-notice-template.js';
import { parseCustomerIdentity } from './customer-identity.js';
import type { CustomerIdentity, CustomerIdentityInput, CustomerPublicKey } from './customer-identity.js';
import { InvalidAcknowledgementSettingsError, InvalidEscalationNoticeSettingsError, InvalidCustomerIdentityError, InvalidProductDataError, InvalidReplySettingsError } from './product.errors.js';
import type { InvalidSlaSettingsError } from './product.errors.js';
import { copySlaSettings, copySlaTimeline, defaultSlaSettings, nextSlaTimeline, NO_SLA_TIMELINE, parseSlaSettings, unconfiguredSlaSettings } from './product-sla.js';
import type { ProductSlaSettings, SlaTimeline } from './product-sla.js';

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
  /** The acknowledgement of new e-mail tickets (ADR-0050). `null` until a PRODUCT_ADMIN configures it: off. Configuration, not personal data. */
  acknowledgement: AcknowledgementSettings | null;
  /** The notice to the customer when the ticket is escalated (ADR-0053). `null` until a PRODUCT_ADMIN configures it: off. Configuration, not personal data. */
  escalationNotice: EscalationNoticeSettings | null;
  /**
   * The SLA of the product (ADR-0058): calendar, targets and flags. Seeded ON with the defaults by `CreateProduct`; `null` for a product stored before
   * ADR-0058, whose SLA is off until a PRODUCT_ADMIN configures it. Configuration, not personal data.
   */
  sla: ProductSlaSettings | null;
  /** ADR-0059: when the SLA was last enabled and the calendar its last change replaced; `null` for a product stored before it (none of either). */
  slaTimeline: SlaTimeline | null;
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
  /** ADR-0058 §8: the IANA zone of the product's SLA calendar, chosen by whoever creates it. Required: there is no fallback zone. */
  readonly timeZone: string;
}

export const PRODUCT_CREATED = 'products.product-created';
export const CUSTOMER_IDENTITY_CONFIGURED = 'products.customer-identity-configured';
export const REPLY_SETTINGS_CONFIGURED = 'products.reply-settings-configured';
export const ACKNOWLEDGEMENT_CONFIGURED = 'products.acknowledgement-configured';
export const ESCALATION_NOTICE_CONFIGURED = 'products.escalation-notice-configured';
export const SLA_CONFIGURED = 'products.sla-configured';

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
    // ADR-0058 §8: a new product is born with its SLA ON, the default targets and hours, in the zone its creator chose.
    const sla = defaultSlaSettings(input.timeZone, true);
    if (sla.isErr()) return Err(new InvalidProductDataError('timeZone'));
    const product = new Product({ id: ctx.nextId(), version: 0, name, prefix: input.prefix, active: true, customerIdentity: null, replySettings: null, acknowledgement: null, escalationNotice: null, sla: sla.unwrap(), slaTimeline: { enabledAt: new Date(ctx.now), calendarChangedAt: null, previousCalendar: null } });
    product.record(eventOf(PRODUCT_CREATED, { type: 'Product', id: product.id, productId: product.id }, { productId: product.id, prefix: input.prefix }, ctx));
    return Ok(product);
  }

  /**
   * `replySettings`, `acknowledgement`, `escalationNotice` and `sla` may be left out: a product that never configured them (and the stores and fixtures of
   * before ADR-0048, ADR-0050, ADR-0053 and ADR-0058) use the defaults, with the SLA off.
   */
  static fromSnapshot(
    snapshot: Omit<ProductSnapshot, 'replySettings' | 'acknowledgement' | 'escalationNotice' | 'sla' | 'slaTimeline'> & {
      readonly sla?: ProductSlaSettings | null;
      readonly slaTimeline?: SlaTimeline | null;
      readonly replySettings?: ReplySettings | null;
      readonly acknowledgement?: AcknowledgementSettings | null;
      readonly escalationNotice?: EscalationNoticeSettings | null;
    },
  ): Product {
    return new Product({
      ...snapshot,
      customerIdentity: copyIdentity(snapshot.customerIdentity),
      replySettings: snapshot.replySettings === null || snapshot.replySettings === undefined ? null : { ...snapshot.replySettings },
      acknowledgement: snapshot.acknowledgement === null || snapshot.acknowledgement === undefined ? null : { ...snapshot.acknowledgement },
      escalationNotice: snapshot.escalationNotice === null || snapshot.escalationNotice === undefined ? null : { ...snapshot.escalationNotice },
      sla: snapshot.sla === null || snapshot.sla === undefined ? null : copySlaSettings(snapshot.sla),
      slaTimeline: snapshot.slaTimeline === null || snapshot.slaTimeline === undefined ? null : copySlaTimeline(snapshot.slaTimeline),
    });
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

  /** The acknowledgement of new e-mail tickets (ADR-0050): off, without a template, until a PRODUCT_ADMIN configures it. */
  get acknowledgement(): AcknowledgementSettings {
    return { ...(this.state.acknowledgement ?? DEFAULT_ACKNOWLEDGEMENT_SETTINGS) };
  }

  /**
   * ADR-0050 §1-3: whether new e-mail tickets get an acknowledgement, and its template (trimmed and NFC, only the allowed fields, at most 2,000 characters;
   * empty is none). Turning it on needs a template. All or nothing; idempotent; the event says that it changed, never the text.
   */
  configureAcknowledgement(input: AcknowledgementSettings, ctx: DomainContext): Result<void, InvalidAcknowledgementSettingsError> {
    const template = parseAcknowledgementTemplate(input.template ?? '');
    if (template.isErr()) return Err(new InvalidAcknowledgementSettingsError('template', template.unwrapErr()));
    if (input.enabled && template.unwrap() === null) return Err(new InvalidAcknowledgementSettingsError('template', 'REQUIRED'));
    const next: AcknowledgementSettings = { enabled: input.enabled, template: template.unwrap() };
    if (this.state.acknowledgement !== null && JSON.stringify(this.acknowledgement) === JSON.stringify(next)) return Ok(undefined);
    this.state = { ...this.state, acknowledgement: next };
    this.record(eventOf(ACKNOWLEDGEMENT_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** The notice to the customer when a ticket is escalated (ADR-0053): off, without a template, until a PRODUCT_ADMIN configures it. */
  get escalationNotice(): EscalationNoticeSettings {
    return { ...(this.state.escalationNotice ?? DEFAULT_ESCALATION_NOTICE_SETTINGS) };
  }

  /**
   * ADR-0053 §1-2: whether the customer is told that their ticket was escalated, and the template (trimmed and NFC, only the allowed fields, at most 2,000
   * characters; empty is none). Turning it on needs a template. All or nothing; idempotent; the event says that it changed, never the text.
   */
  configureEscalationNotice(input: EscalationNoticeSettings, ctx: DomainContext): Result<void, InvalidEscalationNoticeSettingsError> {
    const template = parseEscalationNoticeTemplate(input.template ?? '');
    if (template.isErr()) return Err(new InvalidEscalationNoticeSettingsError('template', template.unwrapErr()));
    if (input.enabled && template.unwrap() === null) return Err(new InvalidEscalationNoticeSettingsError('template', 'REQUIRED'));
    const next: EscalationNoticeSettings = { enabled: input.enabled, template: template.unwrap() };
    if (this.state.escalationNotice !== null && JSON.stringify(this.escalationNotice) === JSON.stringify(next)) return Ok(undefined);
    this.state = { ...this.state, escalationNotice: next };
    this.record(eventOf(ESCALATION_NOTICE_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** The SLA of the product (ADR-0058); for a product that never stored one, the defaults OFF over a placeholder zone (no clock runs on it). */
  get sla(): ProductSlaSettings {
    return copySlaSettings(this.state.sla ?? unconfiguredSlaSettings());
  }

  /**
   * ADR-0058 §1-3, §6, §8: the PRODUCT_ADMIN turns the SLA on or off and sets its calendar, the customer's targets, the level targets and the ON_HOLD pause.
   * The whole set is replaced, normalized; all or nothing. Idempotent; the event says that it changed, never what it is.
   */
  configureSla(input: ProductSlaSettings, ctx: DomainContext): Result<void, InvalidSlaSettingsError> {
    const parsed = parseSlaSettings(input);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    // Both are normalized the same way (every key built in one order), so equal text is the same configuration.
    if (this.state.sla !== null && JSON.stringify(this.state.sla) === JSON.stringify(next)) return Ok(undefined);
    const slaTimeline = nextSlaTimeline(this.slaTimeline, this.sla, next, this.state.sla !== null, ctx.now);
    this.state = { ...this.state, sla: next, slaTimeline };
    this.record(eventOf(SLA_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** ADR-0059: when the SLA was last enabled and the calendar its last change replaced; none of either for a product stored before. */
  get slaTimeline(): SlaTimeline {
    return copySlaTimeline(this.state.slaTimeline ?? NO_SLA_TIMELINE);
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
    return { ...this.state, version: this.version, customerIdentity: copyIdentity(this.state.customerIdentity), replySettings: this.state.replySettings === null ? null : { ...this.state.replySettings }, acknowledgement: this.state.acknowledgement === null ? null : { ...this.state.acknowledgement }, escalationNotice: this.state.escalationNotice === null ? null : { ...this.state.escalationNotice }, sla: this.state.sla === null ? null : copySlaSettings(this.state.sla), slaTimeline: this.state.slaTimeline === null ? null : copySlaTimeline(this.state.slaTimeline) };
  }
}
