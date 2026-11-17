import type { BusinessCalendarProblem } from '../../shared/kernel/business-calendar.js';
import { DomainError } from '../../shared/kernel/domain-error.js';
import type { SignatureTemplateProblem } from '../../shared/kernel/reply-signature.js';
import type { SatisfactionSurveySettingsField } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { WidgetAppearanceProblem, WidgetAppearanceProblemReason, WidgetContrastViolation } from '../../shared/kernel/widget-appearance.js';

// Messages name fields, ids and prefixes only: never a rejected value or a free-text name (golden rule 7).

// The error of "not allowed on this product" is the kernel's, shared with the identity context (one code for clients); re-exported so the products context keeps importing it from here.
export { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';

export class InvalidProductDataError extends DomainError {
  readonly code = 'INVALID_PRODUCT_DATA';
  /**
   * `timeZone`: the IANA zone of the product's SLA calendar (ADR-0058 §8), chosen by whoever creates it. `minimumRole`: the role that reads the time in status
   * report (ADR-0114 decision 12) is not a product role.
   */
  constructor(readonly field: 'name' | 'prefix' | 'timeZone' | 'minimumRole') {
    super(`Invalid product data: ${field}`, { problemField: { field } });
  }
}

/**
 * ADR-0023: the issuer, key set URL or algorithms a product configured to verify its customers' tokens are not usable. The
 * message names the field only: a rejected URL may carry credentials and must never be echoed (golden rule 7).
 */
export class InvalidCustomerIdentityError extends DomainError {
  readonly code = 'INVALID_CUSTOMER_IDENTITY';
  constructor(readonly field: 'issuer' | 'jwksUri' | 'publicKeys' | 'keySource' | 'algorithms' | 'allowedOrigins') {
    super(`Invalid customer identity: ${field}`, { problemField: { field } });
  }
}

/**
 * ADR-0023: one issuer belongs to ONE product. A token is verified with the keys of the product its widget names and must
 * carry that product's issuer, so two products sharing one would let a token of the first open tickets of the second. Raised
 * by the repository, whose unique index is the only race-free check. The message never carries the issuer.
 */
export class CustomerIssuerTakenError extends DomainError {
  readonly code = 'CUSTOMER_ISSUER_TAKEN';
  constructor() {
    super('Another product already uses that customer token issuer');
  }
}

/** ADR-0115 §1, §3: some ticket has the product (any state), or some escalation reaches one of its teams: it is deactivated instead of deleted. */
export class ProductHasTicketsError extends DomainError {
  readonly code = 'PRODUCT_HAS_TICKETS';
  constructor() {
    super('Some ticket or escalation relates the product');
  }
}

/** ADR-0115 §3: an active product is not deleted: deactivating it first stops new tickets, so none can commit while it is deleted. */
export class ProductActiveError extends DomainError {
  readonly code = 'PRODUCT_ACTIVE';
  constructor() {
    super('The product is active: deactivate it before deleting it');
  }
}

/** Prefixes are unique across products (ADR-0018). Raised by the repository, whose unique index is the only race-free check. */
export class ProductPrefixTakenError extends DomainError {
  readonly code = 'PRODUCT_PREFIX_TAKEN';
  constructor(readonly prefix: string) {
    super(`The prefix ${prefix} is already used by another product`);
  }
}

/** ADR-0030: the agent creating a product cannot become its owner (not found or deactivated meanwhile). Nothing is created. */
export class ProductOwnerUnavailableError extends DomainError {
  readonly code = 'PRODUCT_OWNER_UNAVAILABLE';
  constructor() {
    super('The agent creating the product cannot become its owner');
  }
}

/**
 * ADR-0050 §2-3: the acknowledgement of a product breaks a rule: its template has a field outside `{{ticket.number}}`, `{{ticket.subject}}` and
 * `{{product.name}}`, is malformed or too long, or it is turned on without a template (`REQUIRED`). Never the text an admin typed.
 */
export class InvalidAcknowledgementSettingsError extends DomainError {
  readonly code = 'INVALID_ACKNOWLEDGEMENT_SETTINGS';
  constructor(
    readonly field: 'template',
    readonly reason: 'REQUIRED' | 'UNKNOWN_FIELD' | 'MALFORMED' | 'TOO_LONG',
  ) {
    super(`Invalid acknowledgement settings: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/**
 * ADR-0053 §1-2: the escalation notice of a product breaks a rule: its template has a field outside `{{ticket.number}}`, `{{product.name}}` and
 * `{{contact.firstName}}`, is malformed or too long, or it is turned on without a template (`REQUIRED`). Never the text an admin typed.
 */
export class InvalidEscalationNoticeSettingsError extends DomainError {
  readonly code = 'INVALID_ESCALATION_NOTICE_SETTINGS';
  constructor(
    readonly field: 'template',
    readonly reason: 'REQUIRED' | 'UNKNOWN_FIELD' | 'MALFORMED' | 'TOO_LONG',
  ) {
    super(`Invalid escalation notice settings: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** ADR-0086 §1-2: satisfaction survey settings break a rule; never the text an admin typed. */
export class InvalidSatisfactionSurveySettingsError extends DomainError {
  readonly code = 'INVALID_SATISFACTION_SURVEY_SETTINGS';
  constructor(
    readonly field: SatisfactionSurveySettingsField,
    readonly reason: string,
  ) {
    super(`Invalid satisfaction survey settings: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/**
 * ADR-0107 §15, §21: a widget appearance (of a product or of the organization) breaks a rule: an unknown field, a colour that is not `#rrggbb`, a radius
 * outside 0–24, a value outside its list or a malformed logo reference. `field` is the dotted path (`colors.light.accent`); never the value sent.
 */
export class InvalidWidgetAppearanceError extends DomainError {
  readonly code = 'INVALID_WIDGET_APPEARANCE';
  readonly field: string;
  readonly reason: WidgetAppearanceProblemReason;
  constructor({ field, reason }: WidgetAppearanceProblem) {
    super(`Invalid widget appearance: ${field} (${reason})`, { problemField: { field, reason } });
    this.field = field;
    this.reason = reason;
  }
}

/**
 * A violation as a problem member: the ratio rounded DOWN to two decimals, so a refused pair never reads as passing (4.49, not 4.5), with the editable field of the
 * pair and the suggested colour for it.
 */
const violationMember = ({ theme, pair, ratio, required, field, suggestion }: WidgetContrastViolation): WidgetContrastViolation => ({
  theme,
  pair,
  ratio: Math.floor(ratio * 100) / 100,
  required,
  field,
  suggestion,
});

/**
 * ADR-0107 §20, §22: a widget appearance whose resolved pairs (product, then organization, then the Tasuke defaults) miss their contrast: 4.5:1 for the text
 * pairs, 3:1 for the edge, in each theme. Nothing is saved. The problem lists every violation (`violations`: theme, pair, ratio, required, field, suggestion);
 * the suggestion is a colour the kernel computed, never one sent.
 */
export class WidgetAppearanceContrastInsufficientError extends DomainError {
  readonly code = 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT';
  readonly violations: readonly WidgetContrastViolation[];
  constructor(violations: readonly WidgetContrastViolation[]) {
    const members = violations.map(violationMember);
    super(`The widget appearance misses the contrast of ${members.length} colour pair(s)`, { problemMembers: { violations: members.map((v) => ({ ...v })) } });
    this.violations = members;
  }
}

/** One product an organization change would leave without contrast: its id, its name (configuration, not personal data) and its violations. */
export interface ProductContrastBreak {
  readonly productId: string;
  readonly productName: string;
  readonly violations: readonly WidgetContrastViolation[];
}

/**
 * ADR-0107 §22: the organization's widget appearance would leave products that inherit from it without contrast (their own options over the new organization
 * options). Nothing is saved. The problem lists them (`products`: productId, productName, violations).
 */
export class WidgetAppearanceBreaksProductsError extends DomainError {
  readonly code = 'WIDGET_APPEARANCE_BREAKS_PRODUCTS';
  readonly products: readonly ProductContrastBreak[];
  constructor(products: readonly ProductContrastBreak[]) {
    const members = products.map((product) => ({ productId: product.productId, productName: product.productName, violations: product.violations.map(violationMember) }));
    super(`The widget appearance would leave ${members.length} product(s) without contrast`, {
      problemMembers: { products: members.map((product) => ({ ...product, violations: product.violations.map((v) => ({ ...v })) })) },
    });
    this.products = members;
  }
}

/**
 * ADR-0089 §2: a low-rating reason the product already has cannot leave its survey settings; it is archived instead, so the CSAT report can always name the
 * reason of every rating. Names the field, never a reason's text.
 */
export class SatisfactionReasonRemovalNotAllowedError extends DomainError {
  readonly code = 'SATISFACTION_REASON_REMOVAL_NOT_ALLOWED';
  constructor() {
    super('A stored low-rating reason cannot be removed; archive it instead', { problemField: { field: 'lowRatingReasons' } });
  }
}

/**
 * ADR-0008, ADR-0048 §8: reply settings the product cannot keep. Names the field (and, for the signature, the kind of problem: an unknown smart field,
 * a malformed template, one too long), never the value an admin typed.
 */
export class InvalidReplySettingsError extends DomainError {
  readonly code = 'INVALID_REPLY_SETTINGS';
  constructor(
    readonly field: 'undoWindowSeconds' | 'senderName' | 'signature' | 'customerLanguage' | 'quoteMode',
    readonly reason?: SignatureTemplateProblem | 'ATTACHMENT_IN_USE',
  ) {
    super(`Invalid reply settings: ${field}${reason === undefined ? '' : ` (${reason})`}`, { problemField: reason === undefined ? { field } : { field, reason } });
  }
}

/**
 * ADR-0058 §2, §8: SLA settings the product cannot keep. Names the field and the kind of problem (one of `BusinessCalendar`'s for the calendar; a target that
 * is not a whole number of business minutes from 1 to a year; a level row for the help desk level, twice for one level, or too many), never a value.
 */
export class InvalidSlaSettingsError extends DomainError {
  readonly code = 'INVALID_SLA_SETTINGS';
  constructor(
    readonly field: 'calendar' | 'customerTargets' | 'defaultLevelTargets' | 'levelTargets',
    readonly reason: BusinessCalendarProblem | 'INVALID_TARGET' | 'INVALID_LEVEL' | 'DUPLICATE_LEVEL' | 'TOO_MANY_LEVELS',
  ) {
    super(`Invalid SLA settings: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** ADR-0060: the product has no SLA policy with that id (or the id is not one). Never repeats the id. */
export class SlaPolicyNotFoundError extends DomainError {
  readonly code = 'SLA_POLICY_NOT_FOUND';
  constructor() {
    super('The product has no such SLA policy');
  }
}

/** ADR-0060 §8.4: a policy name must have 1 to 60 characters once trimmed. Never repeats the name. */
export class InvalidSlaPolicyNameError extends DomainError {
  readonly code = 'INVALID_SLA_POLICY_NAME';
  constructor() {
    super('An SLA policy name must have 1 to 60 characters');
  }
}

/** ADR-0060 §8.4: another policy of the product already has the name (letter case aside). Never repeats the name. */
export class SlaPolicyNameTakenError extends DomainError {
  readonly code = 'SLA_POLICY_NAME_TAKEN';
  constructor() {
    super('Another SLA policy of the product has that name');
  }
}

/** ADR-0060 §8.5: a product keeps at most 20 SLA policies. */
export class SlaPolicyLimitReachedError extends DomainError {
  readonly code = 'SLA_POLICY_LIMIT_REACHED';
  constructor() {
    super('The product already has the most SLA policies it can keep');
  }
}

/** ADR-0060 §8.3: the default policy is never deleted; another one is marked default first. */
export class DefaultSlaPolicyNotDeletableError extends DomainError {
  readonly code = 'DEFAULT_SLA_POLICY_NOT_DELETABLE';
  constructor() {
    super('The default SLA policy cannot be deleted');
  }
}

/** ADR-0060 §3: the company to assign a policy to (or to read the policies of) does not exist in the organization. Same code as the company registry's. */
export class SlaCompanyNotFoundError extends DomainError {
  readonly code = 'COMPANY_NOT_FOUND';
  constructor() {
    super('The company does not exist');
  }
}

/**
 * ADR-0085 §9: the acknowledgement (ADR-0050) and escalation notice (ADR-0053) settings became the product's pre-created automation rules, so their old PUT
 * endpoints are gone (410). The detail points at where the notice is configured now.
 */
export class NoticeSettingsMovedToAutomationRulesError extends DomainError {
  readonly code = 'NOTICE_SETTINGS_MOVED_TO_AUTOMATION_RULES';
  constructor() {
    super("This notice is configured in the product's automation rules now (GET /v1/products/{productId}/automation-rules, ADR-0085); this setting is gone");
  }
}

// ADR-0107 §21: the refusals of a widget logo upload. Each names the rule, never a file name, a size or a dimension the client sent.

/** 413: the upload is over 256 KB (cut while it streams in). */
export class WidgetLogoTooLargeError extends DomainError {
  readonly code = 'WIDGET_LOGO_TOO_LARGE';
  constructor() {
    super('The logo is over 256 KB');
  }
}

/** 415: the bytes are not PNG, WebP or JPEG (SVG is never accepted), whatever the file name or the declared type said. */
export class UnsupportedWidgetLogoTypeError extends DomainError {
  readonly code = 'UNSUPPORTED_WIDGET_LOGO_TYPE';
  constructor() {
    super('The logo must be PNG, WebP or JPEG');
  }
}

/** 422: the longer side of the image is over 1024 px. Refused rather than shrunk, so the administrator knows what the widget shows. */
export class WidgetLogoDimensionsTooLargeError extends DomainError {
  readonly code = 'WIDGET_LOGO_DIMENSIONS_TOO_LARGE';
  constructor() {
    super('The logo is over 1024 px on its longer side');
  }
}

/** 422: an animated image (or one of several frames): a logo is a still image. */
export class AnimatedWidgetLogoError extends DomainError {
  readonly code = 'WIDGET_LOGO_ANIMATED';
  constructor() {
    super('The logo must not be animated');
  }
}

/** 422: no file, or bytes that cannot be decoded as the image their signature says. */
export class InvalidWidgetLogoImageError extends DomainError {
  readonly code = 'INVALID_WIDGET_LOGO_IMAGE';
  constructor() {
    super('The logo is not a readable image');
  }
}

/** 404: no logo is served for that address (another reference, no logo, an unknown or inactive product): the same answer for all of them. */
export class WidgetLogoNotFoundError extends DomainError {
  readonly code = 'WIDGET_LOGO_NOT_FOUND';
  constructor() {
    super('Widget logo not found');
  }
}
