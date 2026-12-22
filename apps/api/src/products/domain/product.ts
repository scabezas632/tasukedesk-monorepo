import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { parseSignatureTemplate } from '../../shared/kernel/reply-signature.js';
import { DEFAULT_REPLY_SETTINGS, isCustomerLanguage, isQuoteMode, isSenderNameOption, isUndoWindowSeconds } from '../../shared/kernel/reply-settings.js';
import type { ReplySettings } from '../../shared/kernel/reply-settings.js';
import { DEFAULT_ACKNOWLEDGEMENT_SETTINGS, parseAcknowledgementTemplate } from '../../shared/kernel/acknowledgement-template.js';
import type { AcknowledgementSettings } from '../../shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_SETTINGS, parseEscalationNoticeTemplate } from '../../shared/kernel/escalation-notice-template.js';
import type { EscalationNoticeSettings } from '../../shared/kernel/escalation-notice-template.js';
import { isWorkingProductRole } from '../../shared/kernel/actor-ref.js';
import { DEFAULT_TIME_IN_STATUS_REPORT_SETTINGS } from '../../shared/kernel/time-in-status-report-settings.js';
import type { TimeInStatusReportSettings } from '../../shared/kernel/time-in-status-report-settings.js';
import { DEFAULT_SATISFACTION_SURVEY_SETTINGS, fieldOfSatisfactionSettingsProblem, parseSatisfactionSurveySettings } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { SatisfactionSurveySettings, SatisfactionSurveySettingsInput } from '../../shared/kernel/satisfaction-survey-settings.js';
import { changedBrandOptions, logosOf, parseBrand, parseWidgetAppearance, sameWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetAppearanceOptions, WidgetLogoRef } from '../../shared/kernel/widget-appearance.js';
import { changedPublicPageOptions, parsePublicPageOptions } from '../../shared/kernel/public-page-options.js';
import type { PublicPageOptions } from '../../shared/kernel/public-page-options.js';
import { parseCustomerIdentity } from './customer-identity.js';
import type { CustomerIdentity, CustomerIdentityInput, CustomerPublicKey } from './customer-identity.js';
import { InvalidAcknowledgementSettingsError, InvalidEscalationNoticeSettingsError, InvalidSatisfactionSurveySettingsError, SatisfactionReasonRemovalNotAllowedError, InvalidCustomerIdentityError, InvalidProductDataError, InvalidReplySettingsError, InvalidWidgetAppearanceError } from './product.errors.js';
import { DefaultSlaPolicyNotDeletableError, SlaCompanyNotFoundError, SlaPolicyLimitReachedError, SlaPolicyNameTakenError, SlaPolicyNotFoundError } from './product.errors.js';
import type { InvalidSlaPolicyNameError, InvalidSlaSettingsError } from './product.errors.js';
import { copySlaSettings, copySlaTargets, copySlaTimeline, defaultSlaSettings, nextSlaTimeline, NO_SLA_TIMELINE, parseSlaSettings, parseSlaTargets, unconfiguredSlaSettings } from './product-sla.js';
import type { ProductSlaSettings, SlaTimeline } from './product-sla.js';
import { copySlaPolicySet, initialSlaPolicySet, MAX_SLA_POLICIES, parseSlaPolicyName, slaPolicyNameKey } from './sla-policy.js';
import type { SlaPolicy, SlaPolicySet, SlaPolicyTargets } from './sla-policy.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { mcpActionsOf, NO_MCP_ACTIONS, sameMcpActions } from '../../shared/kernel/mcp-actions.js';
import type { McpActionsFlags, McpActionsFlagsInput } from '../../shared/kernel/mcp-actions.js';
import { mcpContentOf, NO_MCP_CONTENT, sameMcpContent } from '../../shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../../shared/kernel/mcp-content.js';
import { AttachmentNotFoundError, AttachmentTooLargeError, TooManyAttachmentsError } from '../../shared/kernel/attachment-file.js';
import { inlineReferencesOf } from '../../shared/kernel/message-body.js';
import { MAX_SIGNATURE_FILE_BYTES, MAX_SIGNATURE_FILES } from './signature-files.js';
import type { SignatureFileRef } from './signature-files.js';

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
  /** ADR-0087 §5: the files of its signature, in the order they were added (the images the template may show). None on a product stored before. */
  signatureFiles: readonly SignatureFileRef[];
  /** The acknowledgement of new e-mail tickets (ADR-0050). `null` until a PRODUCT_ADMIN configures it: off. Configuration, not personal data. */
  acknowledgement: AcknowledgementSettings | null;
  /** The notice to the customer when the ticket is escalated (ADR-0053). `null` until a PRODUCT_ADMIN configures it: off. Configuration, not personal data. */
  escalationNotice: EscalationNoticeSettings | null;
  /** ADR-0086 §1: CSAT survey after resolution; `null` until configured (off by default). Configuration, not personal data. */
  satisfactionSurvey: SatisfactionSurveySettings | null;
  /**
   * ADR-0107 §17, §22: the product's own options of the customer widget, as the kernel parser normalised them. `null` until a PRODUCT_ADMIN configures them
   * (and on a product stored before ADR-0107): everything inherits from the organization. Configuration, not personal data.
   */
  widgetAppearance: WidgetAppearanceOptions | null;
  /** ADR-0163 §1: the product's own brand; `null` until configured: it inherits the organization's. */
  brand: BrandOptions | null;
  /** ADR-0163 §5: the product's own options of its public pages; `null` until configured: they inherit. Configuration, not personal data. */
  publicPages: PublicPageOptions | null;
  /**
   * ADR-0163, migration: the logos the appearance of before the brand still names. Only read, so that no change deletes a file an earlier version shows; gone with
   * that field.
   */
  retainedLogos: readonly WidgetLogoRef[];
  /** ADR-0110 §1: whether the product is a target of internal requests from the tickets of the other products. Off for a new product and one stored before. */
  receivesInternalRequests: boolean;
  /** ADR-0104 §7: the kinds of ticket content the product lets MCP clients receive, each off until turned on (and on a product stored before). Flags only. */
  mcpContent: McpContentFlags;
  /** ADR-0153 §5: the MCP actions the product lets MCP clients take as the agent (replying, and ADR-0156's editing, internal notes, escalating and Linear issue), each off until turned on (and on a product stored before). Flags only. */
  mcpActions: McpActionsFlags;
  /** ADR-0114 decision 12: who reads the time in status report; `null` until a PRODUCT_ADMIN sets it (and on a product stored before): PRODUCT_ADMIN. Configuration, not personal data. */
  timeInStatusReport: TimeInStatusReportSettings | null;
  /**
   * The SLA of the product (ADR-0058): calendar, targets and flags. Seeded ON with the defaults by `CreateProduct`; `null` for a product stored before
   * ADR-0058, whose SLA is off until a PRODUCT_ADMIN configures it. Configuration, not personal data.
   */
  sla: ProductSlaSettings | null;
  /** ADR-0059: when the SLA was last enabled and the calendar its last change replaced; `null` for a product stored before it (none of either). */
  slaTimeline: SlaTimeline | null;
  /**
   * ADR-0060: the named SLA policies (targets only) and the default one. `null` for a product stored before ADR-0060: its targets read as one default policy
   * «Estándar» whose id is the product's (§8.1), written as such by the next save. While it is set, the targets of `sla` are the default policy's.
   */
  slaPolicies: SlaPolicySet | null;
}

/** ADR-0060: what a PRODUCT_ADMIN sets on a policy: its name and its targets. */
export interface SlaPolicyInput {
  readonly name: string;
  readonly targets: SlaPolicyTargets;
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

const copyFiles = (files: readonly SignatureFileRef[]): SignatureFileRef[] => files.map((file) => ({ id: file.id, size: file.size }));
/** A deep copy of a level of the widget appearance (the no-op check compares levels whatever the order of their keys). */
const copyAppearance = ({ colors, logo, ...options }: WidgetAppearanceOptions): WidgetAppearanceOptions => ({
  ...(colors === undefined ? {} : { colors: { ...(colors.light === undefined ? {} : { light: { ...colors.light } }), ...(colors.dark === undefined ? {} : { dark: { ...colors.dark } }) } }),
  ...options,
  ...(logo === undefined ? {} : { logo: { ...logo } }),
});

const copyIdentity = (identity: StoredCustomerIdentity | null): StoredCustomerIdentity | null =>
  identity === null ? null : { ...identity, publicKeys: identity.publicKeys.map((key) => ({ ...key })), algorithms: [...identity.algorithms], allowedOrigins: [...identity.allowedOrigins] };

export interface CreateProductInput {
  readonly name: string;
  readonly prefix: string;
  /** ADR-0058 §8: the IANA zone of the product's SLA calendar, chosen by whoever creates it. Required: there is no fallback zone. */
  readonly timeZone: string;
}

export const PRODUCT_CREATED = 'products.product-created';
export const PRODUCT_RENAMED = 'products.product-renamed';
export const PRODUCT_DEACTIVATED = 'products.product-deactivated';
export const PRODUCT_REACTIVATED = 'products.product-reactivated';
export const PRODUCT_DELETED = 'products.product-deleted';
export const CUSTOMER_IDENTITY_CONFIGURED = 'products.customer-identity-configured';
export const REPLY_SETTINGS_CONFIGURED = 'products.reply-settings-configured';
export const ACKNOWLEDGEMENT_CONFIGURED = 'products.acknowledgement-configured';
export const ESCALATION_NOTICE_CONFIGURED = 'products.escalation-notice-configured';
export const SATISFACTION_SURVEY_CONFIGURED = 'products.satisfaction-survey-configured';
export const WIDGET_APPEARANCE_CONFIGURED = 'products.widget-appearance-configured';
export const PRODUCT_BRAND_CONFIGURED = 'products.brand-configured';
export const PRODUCT_PUBLIC_PAGES_CONFIGURED = 'products.public-pages-configured';
export const INTERNAL_REQUESTS_CONFIGURED = 'products.internal-requests-configured';
export const MCP_CONTENT_CONFIGURED = 'products.mcp-content-configured';
export const MCP_ACTIONS_CONFIGURED = 'products.mcp-actions-configured';
export const TIME_IN_STATUS_REPORT_CONFIGURED = 'products.time-in-status-report-configured';
export const SLA_CONFIGURED = 'products.sla-configured';
export const SLA_POLICY_CREATED = 'products.sla-policy-created';
export const SLA_POLICY_UPDATED = 'products.sla-policy-updated';
export const SLA_POLICY_DELETED = 'products.sla-policy-deleted';
export const DEFAULT_SLA_POLICY_CHANGED = 'products.default-sla-policy-changed';
export const COMPANY_SLA_POLICY_ASSIGNED = 'products.company-sla-policy-assigned';

/** Kept for tickets that have no product yet (triage, ADR-0018): no product may take it. */
export const RESERVED_PREFIX = 'TRI';

const PREFIX = /^[A-Z]{2,5}$/;
const MAX_NAME = 100;
/** The name as the product keeps it (trimmed, one Unicode form), or `undefined` when it is blank or too long. */
const parseProductName = (raw: string): string | undefined => {
  const name = raw.trim().normalize('NFC');
  return name === '' || characterCount(name) > MAX_NAME ? undefined : name;
};

/**
 * A product of the help desk (ADR-0017). Teams are their own aggregate (`Team`, which references the product), so the
 * rule "a product takes tickets once it has its level-1 team" (ADR-0020, ADR-0025) is answered by `canOpenTickets`
 * from what the caller knows about the teams. The prefix never changes: there is no way to edit it. The customer identity
 * (ADR-0023) is configuration of the product: replacing it is allowed any time and the change is recorded without its content.
 */
export class Product extends AggregateRoot<string> {
  private deleted = false;

  private constructor(private state: ProductSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateProductInput, ctx: DomainContext): Result<Product, InvalidProductDataError> {
    const name = parseProductName(input.name);
    if (name === undefined) return Err(new InvalidProductDataError('name'));
    if (!PREFIX.test(input.prefix) || input.prefix === RESERVED_PREFIX) return Err(new InvalidProductDataError('prefix'));
    // ADR-0058 §8: a new product is born with its SLA ON, the default targets and hours, in the zone its creator chose.
    const sla = defaultSlaSettings(input.timeZone, true);
    if (sla.isErr()) return Err(new InvalidProductDataError('timeZone'));
    const id = ctx.nextId();
    // ADR-0060 §8.1: born with one policy, «Estándar», the default, with the default targets; it takes the product's id, as a product stored before the policies does.
    const slaPolicies = initialSlaPolicySet(id, sla.unwrap());
    const product = new Product({ id, version: 0, name, prefix: input.prefix, active: true, customerIdentity: null, replySettings: null, signatureFiles: [], acknowledgement: null, escalationNotice: null, satisfactionSurvey: null, widgetAppearance: null, brand: null, publicPages: null, retainedLogos: [], receivesInternalRequests: false, mcpContent: NO_MCP_CONTENT, mcpActions: NO_MCP_ACTIONS, timeInStatusReport: null, sla: sla.unwrap(), slaTimeline: { enabledAt: new Date(ctx.now), calendarHistory: [] }, slaPolicies });
    product.record(eventOf(PRODUCT_CREATED, { type: 'Product', id: product.id, productId: product.id }, { productId: product.id, prefix: input.prefix }, ctx));
    return Ok(product);
  }

  /**
   * `replySettings`, `acknowledgement`, `escalationNotice`, `widgetAppearance`, `receivesInternalRequests` and `sla` may be left out: a product that never configured them
   * (and the stores and fixtures of before ADR-0048, ADR-0050, ADR-0053, ADR-0058, ADR-0107 and ADR-0110) use the defaults, with the SLA off, the widget appearance
   * inherited and no internal requests.
   */
  static fromSnapshot(
    snapshot: Omit<ProductSnapshot, 'replySettings' | 'signatureFiles' | 'acknowledgement' | 'escalationNotice' | 'satisfactionSurvey' | 'widgetAppearance' | 'brand' | 'publicPages' | 'retainedLogos' | 'receivesInternalRequests' | 'mcpContent' | 'mcpActions' | 'timeInStatusReport' | 'sla' | 'slaTimeline' | 'slaPolicies'> & {
      readonly sla?: ProductSlaSettings | null;
      readonly slaPolicies?: SlaPolicySet | null;
      readonly slaTimeline?: SlaTimeline | null;
      readonly replySettings?: ReplySettings | null;
      readonly signatureFiles?: readonly SignatureFileRef[];
      readonly acknowledgement?: AcknowledgementSettings | null;
      readonly escalationNotice?: EscalationNoticeSettings | null;
      readonly satisfactionSurvey?: SatisfactionSurveySettings | null;
      readonly widgetAppearance?: WidgetAppearanceOptions | null;
      readonly brand?: BrandOptions | null;
      readonly publicPages?: PublicPageOptions | null;
      readonly retainedLogos?: readonly WidgetLogoRef[];
      readonly receivesInternalRequests?: boolean;
      readonly mcpContent?: McpContentFlags | null;
      readonly mcpActions?: McpActionsFlagsInput;
      readonly timeInStatusReport?: TimeInStatusReportSettings | null;
    },
  ): Product {
    return new Product({
      ...snapshot,
      customerIdentity: copyIdentity(snapshot.customerIdentity),
      replySettings: snapshot.replySettings === null || snapshot.replySettings === undefined ? null : { ...snapshot.replySettings },
      signatureFiles: copyFiles(snapshot.signatureFiles ?? []),
      acknowledgement: snapshot.acknowledgement === null || snapshot.acknowledgement === undefined ? null : { ...snapshot.acknowledgement },
      escalationNotice: snapshot.escalationNotice === null || snapshot.escalationNotice === undefined ? null : { ...snapshot.escalationNotice },
      satisfactionSurvey: snapshot.satisfactionSurvey === null || snapshot.satisfactionSurvey === undefined ? null : { ...snapshot.satisfactionSurvey, lowRatingReasons: [...snapshot.satisfactionSurvey.lowRatingReasons] },
      widgetAppearance: snapshot.widgetAppearance === null || snapshot.widgetAppearance === undefined ? null : copyAppearance(snapshot.widgetAppearance),
      brand: snapshot.brand === null || snapshot.brand === undefined ? null : copyAppearance(snapshot.brand),
      publicPages: snapshot.publicPages === null || snapshot.publicPages === undefined ? null : structuredClone(snapshot.publicPages),
      retainedLogos: [...(snapshot.retainedLogos ?? [])],
      receivesInternalRequests: snapshot.receivesInternalRequests ?? false,
      mcpContent: mcpContentOf(snapshot.mcpContent),
      mcpActions: mcpActionsOf(snapshot.mcpActions),
      timeInStatusReport: snapshot.timeInStatusReport === null || snapshot.timeInStatusReport === undefined ? null : { ...snapshot.timeInStatusReport },
      sla: snapshot.sla === null || snapshot.sla === undefined ? null : copySlaSettings(snapshot.sla),
      slaTimeline: snapshot.slaTimeline === null || snapshot.slaTimeline === undefined ? null : copySlaTimeline(snapshot.slaTimeline),
      slaPolicies: snapshot.slaPolicies === null || snapshot.slaPolicies === undefined ? null : copySlaPolicySet(snapshot.slaPolicies),
    });
  }

  /** The name an administrator gave the product: configuration, not personal data. */
  get name(): string {
    return this.state.name;
  }

  /**
   * Renames the product with the rules of its creation (trimmed, NFC, 1 to 100 characters). Only the name: the prefix numbers every ticket and e-mail thread and never
   * changes (ADR-0018). Nothing stored elsewhere is rewritten; later e-mails and widget texts read the new name. Idempotent; the event carries the id only (golden rule 7).
   */
  rename(name: string, ctx: DomainContext): Result<void, InvalidProductDataError> {
    const next = parseProductName(name);
    if (next === undefined) return Err(new InvalidProductDataError('name'));
    if (next === this.state.name) return Ok(undefined);
    this.state = { ...this.state, name: next };
    this.record(eventOf(PRODUCT_RENAMED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** An inactive product takes no tickets and authenticates no customers. */
  get active(): boolean {
    return this.state.active;
  }

  /**
   * ADR-0115 §4: the product stops taking tickets and authenticating customers; its tickets and configuration stay as they are, so reactivating restores it. Open tickets
   * do not prevent it. Idempotent; the event carries the id only.
   */
  deactivate(ctx: DomainContext): void {
    this.setActive(false, PRODUCT_DEACTIVATED, ctx);
  }

  /** ADR-0115 §4: an inactive product takes tickets again, with the configuration it had. Idempotent; the event carries the id only. */
  reactivate(ctx: DomainContext): void {
    this.setActive(true, PRODUCT_REACTIVATED, ctx);
  }

  /** ADR-0115 §3: the definitive delete, decided by `DeleteProduct` (no ticket relates the product). The repository removes it on save. Idempotent; the event carries the id only. */
  delete(ctx: DomainContext): void {
    if (this.deleted) return;
    this.deleted = true;
    this.record(eventOf(PRODUCT_DELETED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
  }

  get isDeleted(): boolean {
    return this.deleted;
  }

  private setActive(active: boolean, eventType: string, ctx: DomainContext): void {
    if (this.state.active === active) return;
    this.state = { ...this.state, active };
    this.record(eventOf(eventType, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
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
   * e-mail; trimmed and NFC, empty is none), the customer's language and what a reply quotes (ADR-0073 §3). All or nothing: a field it refuses changes nothing. Idempotent; the event says
   * that they changed, never what they are.
   */
  configureReplySettings(input: ReplySettings, ctx: DomainContext): Result<void, InvalidReplySettingsError> {
    if (!isUndoWindowSeconds(input.undoWindowSeconds)) return Err(new InvalidReplySettingsError('undoWindowSeconds'));
    if (!isSenderNameOption(input.senderName)) return Err(new InvalidReplySettingsError('senderName'));
    if (!isCustomerLanguage(input.customerLanguage)) return Err(new InvalidReplySettingsError('customerLanguage'));
    if (!isQuoteMode(input.quoteMode)) return Err(new InvalidReplySettingsError('quoteMode'));
    const signature = parseSignatureTemplate(input.signature ?? '', this.state.signatureFiles.map((file) => file.id));
    if (signature.isErr()) return Err(new InvalidReplySettingsError('signature', signature.unwrapErr()));
    const next: ReplySettings = { undoWindowSeconds: input.undoWindowSeconds, senderName: input.senderName, signature: signature.unwrap(), customerLanguage: input.customerLanguage, quoteMode: input.quoteMode };
    if (JSON.stringify(this.replySettings) === JSON.stringify(next) && this.state.replySettings !== null) return Ok(undefined);
    this.state = { ...this.state, replySettings: next };
    this.record(eventOf(REPLY_SETTINGS_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** ADR-0087 §5: the files of the signature, in the order they were added. */
  get signatureFiles(): readonly SignatureFileRef[] {
    return copyFiles(this.state.signatureFiles);
  }

  /**
   * ADR-0087 §5 and assumption A6: one more file of the signature, at most `MAX_SIGNATURE_FILES` of at most `MAX_SIGNATURE_FILE_BYTES` each. Checked here with the
   * product's version, so two uploads at once cannot both pass the cap. The event says that the settings changed, never what the file is.
   */
  attachSignatureFile(file: SignatureFileRef, ctx: DomainContext): Result<void, TooManyAttachmentsError | AttachmentTooLargeError> {
    if (file.size > MAX_SIGNATURE_FILE_BYTES) return Err(new AttachmentTooLargeError('FILE'));
    if (this.state.signatureFiles.length >= MAX_SIGNATURE_FILES) return Err(new TooManyAttachmentsError());
    this.state = { ...this.state, signatureFiles: [...this.state.signatureFiles, { id: file.id, size: file.size }] };
    this.record(eventOf(REPLY_SETTINGS_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /**
   * ADR-0087 §5: the signature stops having one of its files (any letter case of its id). A file the signature still shows stays (`ATTACHMENT_IN_USE`): the
   * template would refer to a file it no longer has. Only the reference goes; its bytes are the caller's to keep, since stored replies may show them.
   */
  detachSignatureFile(fileId: string, ctx: DomainContext): Result<void, AttachmentNotFoundError | InvalidReplySettingsError> {
    const id = canonicalUuid(fileId);
    if (id === undefined || !this.state.signatureFiles.some((file) => file.id === id)) return Err(new AttachmentNotFoundError());
    const template = this.replySettings.signature;
    if (template !== null) {
      const shown = inlineReferencesOf(template, 'MARKDOWN');
      if ([...shown.images, ...shown.files].includes(id)) return Err(new InvalidReplySettingsError('signature', 'ATTACHMENT_IN_USE'));
    }
    this.state = { ...this.state, signatureFiles: this.state.signatureFiles.filter((file) => file.id !== id) };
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

  /** ADR-0086 §1: CSAT survey settings; off with no template until a PRODUCT_ADMIN configures them. */
  get satisfactionSurvey(): SatisfactionSurveySettings {
    const stored = this.state.satisfactionSurvey ?? DEFAULT_SATISFACTION_SURVEY_SETTINGS;
    return { ...stored, lowRatingReasons: [...stored.lowRatingReasons], excludedCompanyIds: [...stored.excludedCompanyIds], excludedTopicIds: [...stored.excludedTopicIds] };
  }

  /**
   * ADR-0086 §1, ADR-0089 §2: replaces the survey settings. A stored low-rating reason is never dropped (archived instead), and a reason the input sends without
   * `archived` keeps its stored mark (a new one is active).
   */
  configureSatisfactionSurvey(input: SatisfactionSurveySettingsInput, ctx: DomainContext): Result<void, InvalidSatisfactionSurveySettingsError | SatisfactionReasonRemovalNotAllowedError> {
    const current = this.satisfactionSurvey;
    const stored = new Map(current.lowRatingReasons.map((reason) => [reason.id, reason.archived]));
    const parsed = parseSatisfactionSurveySettings({
      ...input,
      lowRatingReasons: input.lowRatingReasons.map((reason) => ({ ...reason, archived: reason.archived ?? stored.get(reason.id) ?? false })),
      reportMinimumRole: input.reportMinimumRole ?? current.reportMinimumRole,
      excludedCompanyIds: input.excludedCompanyIds ?? current.excludedCompanyIds,
      excludedTopicIds: input.excludedTopicIds ?? current.excludedTopicIds,
    });
    if (parsed.isErr()) return Err(new InvalidSatisfactionSurveySettingsError(...fieldOfSatisfactionSettingsProblem(parsed.unwrapErr())));
    const next = parsed.unwrap();
    const kept = new Set(next.lowRatingReasons.map((reason) => reason.id));
    if ([...stored.keys()].some((id) => !kept.has(id))) return Err(new SatisfactionReasonRemovalNotAllowedError());
    if (this.state.satisfactionSurvey !== null && JSON.stringify(this.satisfactionSurvey) === JSON.stringify(next)) return Ok(undefined);
    this.state = { ...this.state, satisfactionSurvey: next };
    this.record(eventOf(SATISFACTION_SURVEY_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** ADR-0115 §2: a deleted topic (its canonical id) leaves the survey's excluded topics; the rest of the settings stay. Records the change only when it was listed. */
  forgetSurveyExcludedTopic(topicId: string, ctx: DomainContext): void {
    const stored = this.state.satisfactionSurvey;
    if (stored === null || !stored.excludedTopicIds.includes(topicId)) return;
    this.state = { ...this.state, satisfactionSurvey: { ...stored, excludedTopicIds: stored.excludedTopicIds.filter((id) => id !== topicId) } };
    this.record(eventOf(SATISFACTION_SURVEY_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
  }

  /** ADR-0107 §22: the product's own widget options; empty (inherit everything from the organization) until a PRODUCT_ADMIN configures them. A copy. */
  get widgetAppearance(): WidgetAppearanceOptions {
    return copyAppearance(this.state.widgetAppearance ?? {});
  }

  /**
   * ADR-0107 §17, §22: replaces the product's own widget options with the input, parsed by the kernel (an option left out inherits again). Contrast is checked
   * by the use case on the resolved pairs, which mix this level with the organization's. Saving the same options, or none on a product that never had any,
   * changes nothing. The event carries the id only (golden rule 7).
   */
  configureWidgetAppearance(input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    const parsed = parseWidgetAppearance(input);
    if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
    const next = parsed.unwrap();
    if (sameWidgetAppearance(this.widgetAppearance, next)) return Ok(undefined);
    this.state = { ...this.state, widgetAppearance: next };
    this.record(eventOf(WIDGET_APPEARANCE_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** ADR-0163 §1: the product's own brand; empty (inherit everything from the organization) until a PRODUCT_ADMIN configures it. A copy. */
  get brand(): BrandOptions {
    return copyAppearance(this.state.brand ?? {});
  }

  /** ADR-0163 §1, §4: replaces the product's own brand, with the rules of `configureWidgetAppearance`. The event names the options that changed, never their values. */
  configureBrand(input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    const parsed = parseBrand(input);
    if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
    const next = parsed.unwrap();
    const options = changedBrandOptions(this.brand, next);
    if (options.length === 0) return Ok(undefined);
    this.state = { ...this.state, brand: next };
    this.record(eventOf(PRODUCT_BRAND_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, options }, ctx));
    return Ok(undefined);
  }

  /** ADR-0163 §5: the product's own options of its public pages; empty (inherit everything) until a PRODUCT_ADMIN configures them. A copy. */
  get publicPages(): PublicPageOptions {
    return structuredClone(this.state.publicPages ?? {});
  }

  /** ADR-0163 §4, §5: replaces them, with the rules of `configureBrand`. The event names the options that changed, never their values nor a text (golden rule 7). */
  configurePublicPages(input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    const parsed = parsePublicPageOptions(input);
    if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
    const next = parsed.unwrap();
    const options = changedPublicPageOptions(this.publicPages, next);
    if (options.length === 0) return Ok(undefined);
    this.state = { ...this.state, publicPages: next };
    this.record(eventOf(PRODUCT_PUBLIC_PAGES_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, options }, ctx));
    return Ok(undefined);
  }

  /** Every logo the product names: its widget's, its brand's, its public pages' and the ones of before the brand. A file is deleted only when it is in none of them (ADR-0163). */
  get namedLogos(): readonly WidgetLogoRef[] {
    return [...logosOf(this.widgetAppearance), ...logosOf(this.brand), ...logosOf(this.publicPages), ...this.state.retainedLogos];
  }

  /** ADR-0110 §1: whether the product appears among the targets of an internal request. Off until a PRODUCT_ADMIN turns it on. */
  get receivesInternalRequests(): boolean {
    return this.state.receivesInternalRequests;
  }

  /**
   * ADR-0110 §1: turns on or off whether the product receives internal requests; independent of whether it takes tickets of customers. The same value changes
   * nothing and records nothing. The event says that it changed (the id only), as every setting of a product.
   */
  configureInternalRequests(receives: boolean, ctx: DomainContext): void {
    if (this.state.receivesInternalRequests === receives) return;
    this.state = { ...this.state, receivesInternalRequests: receives };
    this.record(eventOf(INTERNAL_REQUESTS_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
  }

  /** ADR-0104 §7: the kinds of ticket content the product lets MCP clients receive (the second key: each kind also needs the client's permission). */
  get mcpContent(): McpContentFlags {
    return { ...this.state.mcpContent };
  }

  /**
   * ADR-0104 §7: sets the four switches at once; who may (a TENANT_ADMIN, or a PRODUCT_ADMIN the organization delegates it to) is the use case's policy. The same
   * flags change nothing and record nothing; the event carries the flags as they are now (flags only, never content), for the audit trail.
   */
  configureMcpContent(content: McpContentFlags, ctx: DomainContext): void {
    const next = mcpContentOf(content);
    if (sameMcpContent(this.state.mcpContent, next)) return;
    this.state = { ...this.state, mcpContent: next };
    this.record(eventOf(MCP_CONTENT_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, ...next }, ctx));
  }

  /** ADR-0153 §5: the MCP actions the product lets MCP clients take (the second key: each action also needs the client's permission). */
  get mcpActions(): McpActionsFlags {
    return { ...this.state.mcpActions };
  }

  /**
   * ADR-0153 §5: sets the switches at once; who may (a TENANT_ADMIN, or a PRODUCT_ADMIN the organization delegates it to) is the use case's policy. The same
   * flags change nothing and record nothing; the event carries the flags as they are now (flags only), for the audit trail.
   */
  configureMcpActions(actions: McpActionsFlags, ctx: DomainContext): void {
    const next = mcpActionsOf(actions);
    if (sameMcpActions(this.state.mcpActions, next)) return;
    this.state = { ...this.state, mcpActions: next };
    this.record(eventOf(MCP_ACTIONS_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, ...next }, ctx));
  }

  /** ADR-0114 decision 12: the least role that reads the time in status report; PRODUCT_ADMIN until a PRODUCT_ADMIN sets it. Independent of the CSAT report role. */
  get timeInStatusReport(): TimeInStatusReportSettings {
    return { ...(this.state.timeInStatusReport ?? DEFAULT_TIME_IN_STATUS_REPORT_SETTINGS) };
  }

  /**
   * ADR-0114 decision 12: sets the least role that reads the time in status report. `minimumRole` is the caller's text: one that is not a product role is
   * refused. The same role changes nothing and records nothing; the event says that it changed (the id only), as every setting of a product.
   */
  configureTimeInStatusReport(minimumRole: string, ctx: DomainContext): Result<void, InvalidProductDataError> {
    if (!isWorkingProductRole(minimumRole)) return Err(new InvalidProductDataError('minimumRole')); // ADR-0121 opens only the CSAT report to VIEWER
    if (this.timeInStatusReport.minimumRole === minimumRole) return Ok(undefined);
    this.state = { ...this.state, timeInStatusReport: { minimumRole } };
    this.record(eventOf(TIME_IN_STATUS_REPORT_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /**
   * The SLA of the product (ADR-0058); for a product that never stored one, the defaults OFF over a placeholder zone (no clock runs on it). Since ADR-0060 its
   * targets are the default policy's: what `GET /sla` reads and the clocks of a ticket without a company use.
   */
  get sla(): ProductSlaSettings {
    const base = this.state.sla ?? unconfiguredSlaSettings();
    return copySlaSettings({ ...base, ...this.defaultPolicy() });
  }

  /**
   * ADR-0058 §1-3, §6, §8: the PRODUCT_ADMIN turns the SLA on or off and sets its calendar, the customer's targets, the level targets and the ON_HOLD pause.
   * The whole set is replaced, normalized; all or nothing. Idempotent; the event says that it changed, never what it is.
   */
  configureSla(input: ProductSlaSettings, ctx: DomainContext): Result<void, InvalidSlaSettingsError> {
    const parsed = parseSlaSettings(input);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    // Both are normalized the same way (every key built in one order), so equal text is the same configuration. The current one is what the product reads: its
    // targets are the default policy's (ADR-0060), which a policy edit may have changed since the settings were stored.
    if (this.state.sla !== null && JSON.stringify(this.sla) === JSON.stringify(next)) return Ok(undefined);
    const slaTimeline = nextSlaTimeline(this.slaTimeline, this.sla, next, this.state.sla !== null, ctx.now);
    // ADR-0060: the targets of the SLA are the default policy's, so replacing them replaces that policy's targets (the other policies keep theirs).
    const set = this.slaPolicies;
    const policies = set.policies.map((policy) => (policy.id === set.defaultPolicyId ? { id: policy.id, name: policy.name, ...copySlaTargets(next) } : policy));
    this.state = { ...this.state, sla: next, slaTimeline, slaPolicies: { defaultPolicyId: set.defaultPolicyId, policies } };
    this.record(eventOf(SLA_CONFIGURED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  /** ADR-0059: when the SLA was last enabled and the calendar its last change replaced; none of either for a product stored before. */
  get slaTimeline(): SlaTimeline {
    return copySlaTimeline(this.state.slaTimeline ?? NO_SLA_TIMELINE);
  }

  /** ADR-0060: the SLA policies of the product, in the order they were created, and the default one; for a product stored before them, its targets as «Estándar» (§8.1). */
  get slaPolicies(): SlaPolicySet {
    return copySlaPolicySet(this.state.slaPolicies ?? initialSlaPolicySet(this.id, this.state.sla ?? unconfiguredSlaSettings()));
  }

  /** ADR-0060 §3, §8.2: the policy `policyId` names, or the default one when it names none of the product's (none assigned, or a policy deleted since). */
  effectiveSlaPolicy(policyId: string | null): SlaPolicy {
    const set = this.slaPolicies;
    const id = policyId === null ? undefined : canonicalUuid(policyId);
    return set.policies.find((policy) => policy.id === id) ?? this.defaultPolicy();
  }

  /** ADR-0060 §1, §8.4, §8.5: a new policy, not default, with a name no other policy of the product has and valid targets. All or nothing; the event carries ids only. */
  createSlaPolicy(input: SlaPolicyInput, ctx: DomainContext): Result<string, InvalidSlaPolicyNameError | SlaPolicyNameTakenError | SlaPolicyLimitReachedError | InvalidSlaSettingsError> {
    const set = this.slaPolicies;
    if (set.policies.length >= MAX_SLA_POLICIES) return Err(new SlaPolicyLimitReachedError());
    const decided = this.decidePolicy(input, null);
    if (decided.isErr()) return decided;
    const policy: SlaPolicy = { id: ctx.nextId(), ...decided.unwrap() };
    this.state = { ...this.state, slaPolicies: { defaultPolicyId: set.defaultPolicyId, policies: [...set.policies, policy] } };
    this.record(eventOf(SLA_POLICY_CREATED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, policyId: policy.id }, ctx));
    return Ok(policy.id);
  }

  /** ADR-0060 §6: renames a policy and replaces its targets. Idempotent. Running clocks keep the targets they started with (§4): this only says what later clocks take. */
  updateSlaPolicy(policyId: string, input: SlaPolicyInput, ctx: DomainContext): Result<void, SlaPolicyNotFoundError | InvalidSlaPolicyNameError | SlaPolicyNameTakenError | InvalidSlaSettingsError> {
    const set = this.slaPolicies;
    const current = this.policyOf(policyId);
    if (current === undefined) return Err(new SlaPolicyNotFoundError());
    const decided = this.decidePolicy(input, current.id);
    if (decided.isErr()) return decided;
    const next: SlaPolicy = { id: current.id, ...decided.unwrap() };
    if (JSON.stringify(next) === JSON.stringify(current)) return Ok(undefined);
    this.state = { ...this.state, slaPolicies: { defaultPolicyId: set.defaultPolicyId, policies: set.policies.map((policy) => (policy.id === next.id ? next : policy)) } };
    this.record(eventOf(SLA_POLICY_UPDATED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, policyId: next.id }, ctx));
    return Ok(undefined);
  }

  /** ADR-0060 §8.2, §8.3: removes a policy that is not the default. Its companies fall back to the default policy (the reads resolve a deleted policy to it). */
  deleteSlaPolicy(policyId: string, ctx: DomainContext): Result<void, SlaPolicyNotFoundError | DefaultSlaPolicyNotDeletableError> {
    const set = this.slaPolicies;
    const policy = this.policyOf(policyId);
    if (policy === undefined) return Err(new SlaPolicyNotFoundError());
    if (policy.id === set.defaultPolicyId) return Err(new DefaultSlaPolicyNotDeletableError());
    this.state = { ...this.state, slaPolicies: { defaultPolicyId: set.defaultPolicyId, policies: set.policies.filter((p) => p.id !== policy.id) } };
    this.record(eventOf(SLA_POLICY_DELETED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, policyId: policy.id, defaultPolicyId: set.defaultPolicyId }, ctx));
    return Ok(undefined);
  }

  /** ADR-0060 §1, §8.7: marks a policy as the default one (exactly one is). Idempotent. It applies to the companies with no assignment, for the clocks that start after. */
  setDefaultSlaPolicy(policyId: string, ctx: DomainContext): Result<void, SlaPolicyNotFoundError> {
    const set = this.slaPolicies;
    const policy = this.policyOf(policyId);
    if (policy === undefined) return Err(new SlaPolicyNotFoundError());
    if (policy.id === set.defaultPolicyId) return Ok(undefined);
    this.state = { ...this.state, slaPolicies: { defaultPolicyId: policy.id, policies: set.policies } };
    this.record(eventOf(DEFAULT_SLA_POLICY_CHANGED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, policyId: policy.id, previousPolicyId: set.defaultPolicyId }, ctx));
    return Ok(undefined);
  }

  /**
   * ADR-0060 §3: the product decides that a company is assigned one of its policies (`null`: none, so the default applies) and records it with ids only (§7).
   * The assignment itself is kept apart from the product (companies are many); recording it here moves the product's version, so it never races a deletion.
   */
  assignCompanySlaPolicy(companyId: string, policyId: string | null, ctx: DomainContext): Result<void, SlaCompanyNotFoundError | SlaPolicyNotFoundError> {
    // A value that is not an id names no company (it never reaches the event nor a store); any letter case of one is recorded canonical.
    const company = canonicalUuid(companyId);
    if (company === undefined) return Err(new SlaCompanyNotFoundError());
    const policy = policyId === null ? null : this.policyOf(policyId);
    if (policy === undefined) return Err(new SlaPolicyNotFoundError());
    this.record(eventOf(COMPANY_SLA_POLICY_ASSIGNED, { type: 'Product', id: this.id, productId: this.id }, { productId: this.id, companyId: company, policyId: policy?.id ?? null }, ctx));
    return Ok(undefined);
  }

  private policyOf(policyId: string): SlaPolicy | undefined {
    const id = canonicalUuid(policyId);
    return id === undefined ? undefined : this.slaPolicies.policies.find((policy) => policy.id === id);
  }

  private defaultPolicy(): SlaPolicy {
    const set = this.slaPolicies;
    const policy = set.policies.find((p) => p.id === set.defaultPolicyId);
    if (policy === undefined) throw new Error('The default SLA policy of a product is not one of its policies');
    return policy;
  }

  /** The name and targets of a policy as stored, with the name free among the OTHER policies of the product (`self`, when it renames itself). */
  private decidePolicy(input: SlaPolicyInput, self: string | null): Result<Omit<SlaPolicy, 'id'>, InvalidSlaPolicyNameError | SlaPolicyNameTakenError | InvalidSlaSettingsError> {
    const name = parseSlaPolicyName(input.name);
    if (name.isErr()) return name;
    const key = slaPolicyNameKey(name.unwrap());
    if (this.slaPolicies.policies.some((policy) => policy.id !== self && slaPolicyNameKey(policy.name) === key)) return Err(new SlaPolicyNameTakenError());
    const targets = parseSlaTargets(input.targets);
    if (targets.isErr()) return targets;
    return Ok({ name: name.unwrap(), ...targets.unwrap() });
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
    return { ...this.state, version: this.version, customerIdentity: copyIdentity(this.state.customerIdentity), replySettings: this.state.replySettings === null ? null : { ...this.state.replySettings }, signatureFiles: copyFiles(this.state.signatureFiles), acknowledgement: this.state.acknowledgement === null ? null : { ...this.state.acknowledgement }, escalationNotice: this.state.escalationNotice === null ? null : { ...this.state.escalationNotice }, widgetAppearance: this.state.widgetAppearance === null ? null : copyAppearance(this.state.widgetAppearance), sla: this.state.sla === null ? null : this.sla, slaTimeline: this.state.slaTimeline === null ? null : copySlaTimeline(this.state.slaTimeline), slaPolicies: this.state.slaPolicies === null ? null : copySlaPolicySet(this.state.slaPolicies) };
  }
}
