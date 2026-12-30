import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { BrandHighlightDoc } from '../../../shared/infrastructure/persistence/stored-brand.js';
import { PublicPagesSchema } from '../../../shared/infrastructure/persistence/public-pages.schema.js';
import type { PublicPagesDoc } from '../../../shared/infrastructure/persistence/public-pages.schema.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CustomerSlaTargets, LevelSlaTargets, LevelSlaTargetsRow, ProductSlaSettings, SlaTimeline } from '../../domain/product-sla.js';

export const PRODUCTS_COLLECTION = 'products';

/** How the product proves who its customers are (ADR-0023). Configuration, not personal data. */
export interface CustomerIdentityDoc {
  issuer: string;
  /** The key set URL, or `null` when the product configured its keys (ADR-0023, ADR-0044). */
  jwksUri: string | null;
  /** The configured public keys, public members only; absent on a document stored before ADR-0044, which is none. */
  publicKeys?: CustomerPublicKeyDoc[];
  algorithms: string[];
  /** ADR-0044: the origins of the widget's pages; absent on a document stored before it, which is none. */
  allowedOrigins?: string[];
}

/** A configured public key (a public JWK). Public by definition: configuration, not a secret. */
export interface CustomerPublicKeyDoc {
  kid: string;
  kty: 'RSA' | 'EC' | 'OKP';
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
}

const CustomerPublicKeySchema = new Schema<CustomerPublicKeyDoc>(
  {
    kid: { type: String, required: true },
    kty: { type: String, required: true },
    crv: { type: String, required: false },
    x: { type: String, required: false },
    y: { type: String, required: false },
    n: { type: String, required: false },
    e: { type: String, required: false },
  },
  { _id: false },
);

/** ADR-0104 §7: the MCP content switches of a product as stored; a kind left out is off. */
export interface McpContentDoc {
  conversation?: boolean;
  internalNotes?: boolean;
  escalationDialogue?: boolean;
  ticketData?: boolean;
  /** ADR-0157 §1: absent (a document of before it): off, no migration. */
  attachments?: boolean;
}

/** ADR-0153 §5, ADR-0156 §8: the MCP action switches of a product as stored; an action left out (a document of before ADR-0156 has only `reply`) is off. */
export interface McpActionsDoc {
  reply?: boolean;
  editTicket?: boolean;
  internalNote?: boolean;
  escalate?: boolean;
  linearIssue?: boolean;
}

export interface ProductDoc extends VersionedDoc {
  /** ADR-0030: the tenant the product belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  name: string;
  prefix: string;
  active: boolean;
  customerIdentity: CustomerIdentityDoc | null;
  /** ADR-0048 §8: how the replies of the product leave; absent or `null` until a PRODUCT_ADMIN configures them (the defaults apply). Configuration, not personal data. */
  replySettings?: ReplySettingsDoc | null;
  /** ADR-0087 §5: the files of the signature (id and size), in the order they were added; absent on a product stored before it (none). Ids only, no name. */
  signatureFiles?: SignatureFileDoc[];
  /** ADR-0050: the acknowledgement of new e-mail tickets; absent or `null` until a PRODUCT_ADMIN configures it (off). Configuration, not personal data. */
  acknowledgement?: AcknowledgementDoc | null;
  /** ADR-0053: the notice to the customer when a ticket is escalated; absent or `null` until a PRODUCT_ADMIN configures it (off). Same shape as the acknowledgement. */
  escalationNotice?: AcknowledgementDoc | null;
  /** ADR-0086: CSAT survey settings; absent or `null` until configured (off). */
  satisfactionSurvey?: SatisfactionSurveyDoc | null;
  /** ADR-0163 §1: the product's own brand (colours, radius, logos); absent or `null` until configured: everything inherits. */
  brand?: WidgetAppearanceDoc | null;
  /** ADR-0182 §1: the highlight of that brand, apart from it; `null` or absent without one. */
  brandHighlight?: BrandHighlightDoc | null;
  /** ADR-0185 §1: the category of Tasu of that brand, apart from it too; `null` or absent without one. */
  brandTasuCategory?: string | null;
  /** ADR-0163 §2: what the product's widget sets or replaces of the brand; absent or `null` until configured. */
  widget?: WidgetAppearanceDoc | null;
  /** ADR-0163 §5: what the product's public pages set or replace of the brand; absent or `null` until configured. */
  publicPages?: PublicPagesDoc | null;
  /**
   * ADR-0107 §17, §22: the look of before the brand, which `2026-12-22-001-brand` copied into `brand` and `widget`. NEVER written: a replica of an earlier version
   * reads it during an update. Its logos are kept while it exists; a later version drops it.
   */
  widgetAppearance?: WidgetAppearanceDoc | null;
  /** ADR-0110 §1: whether the product receives internal requests; absent on a product stored before it, which reads as off (no migration). */
  receivesInternalRequests?: boolean;
  /** ADR-0104 §7: the MCP content switches, one boolean per kind; absent (or a kind absent) on a product stored before it, which reads as off (no migration). */
  mcpContent?: McpContentDoc | null;
  /** ADR-0153 §5: the MCP action switches; absent on a product stored before it, which reads as off (no migration). */
  mcpActions?: McpActionsDoc | null;
  /** ADR-0114 decision 12: who reads the time in status report; absent or `null` until set (and on a product stored before): PRODUCT_ADMIN (no migration). */
  timeInStatusReport?: TimeInStatusReportDoc | null;
  /** ADR-0058: the SLA of the product, as the domain normalized it; absent or `null` on a product stored before ADR-0058 (off). Configuration, not personal data. */
  sla?: SlaDoc | null;
  /** ADR-0059: when the SLA was last enabled and the calendar its last change replaced; absent or `null` on a product stored before (none of either). */
  slaTimeline?: SlaTimelineDoc | null;
  /** ADR-0060: the SLA policies and the default one; absent or `null` on a product stored before ADR-0060 (its targets read as «Estándar», §8.1). */
  slaPolicies?: SlaPoliciesDoc | null;
}

/** ADR-0060: one SLA policy: its id (BSON UUID), its name (configuration chosen by an administrator) and its targets, as the domain normalized them. */
export interface SlaPolicyDoc {
  id: Binary;
  name: string;
  customerTargets: CustomerSlaTargets;
  defaultLevelTargets: LevelSlaTargets;
  levelTargets: readonly LevelSlaTargetsRow[];
}

/** ADR-0060: the policies of a product (at most 20, so they live in its document) and the default one. */
export interface SlaPoliciesDoc {
  defaultPolicyId: Binary;
  policies: SlaPolicyDoc[];
}

const SlaPoliciesSchema = new Schema<SlaPoliciesDoc>(
  {
    defaultPolicyId: { type: Schema.Types.UUID, required: true },
    policies: {
      type: [
        new Schema<SlaPolicyDoc>(
          {
            id: { type: Schema.Types.UUID, required: true },
            name: { type: String, required: true },
            // Written only by the repository from validated targets: kept as mixed values, so their nested records stay exactly as written (like `sla`).
            customerTargets: { type: Schema.Types.Mixed, required: true },
            defaultLevelTargets: { type: Schema.Types.Mixed, required: true },
            levelTargets: { type: Schema.Types.Mixed, required: true },
          },
          { _id: false, minimize: false },
        ),
      ],
      required: true,
    },
  },
  { _id: false },
);

/** ADR-0059: the domain's `SlaTimeline`, stored as it is (the calendar in the normalized form of the settings). */
export type SlaTimelineDoc = SlaTimeline;

/**
 * ADR-0058: the SLA as the domain normalized it (every weekday, intervals in order, holidays sorted once, targets keyed by priority), stored as it is: one shape
 * for the settings and the document, so the mapping is the domain's single deep copy (`copySlaSettings`).
 */
export type SlaDoc = ProductSlaSettings;

// Small, fixed and written only by the repository from validated settings: kept as one mixed value, so its nested records stay exactly as written.
const SlaSchema = new Schema<SlaDoc>(
  {
    enabled: { type: Boolean, required: true },
    pauseOnHold: { type: Boolean, required: true },
    measureFirstResponse: { type: Boolean, default: true }, // ADR-0135 §1: absent in documents stored before it, which read as on
    unmeasuredTakeTeamIds: { type: [String], default: [] }, // ADR-0136 §5: absent in documents stored before it, which read as none
    calendar: { type: Schema.Types.Mixed, required: true },
    customerTargets: { type: Schema.Types.Mixed, required: true },
    defaultLevelTargets: { type: Schema.Types.Mixed, required: true },
    levelTargets: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false, minimize: false },
);

export interface AcknowledgementDoc {
  enabled: boolean;
  template: string | null;
}

const AcknowledgementSchema = new Schema<AcknowledgementDoc>(
  {
    enabled: { type: Boolean, required: true },
    template: { type: String, required: false, default: null },
  },
  { _id: false },
);

export interface TimeInStatusReportDoc {
  minimumRole: string;
}

export interface SatisfactionSurveyDoc {
  enabled: boolean;
  delayHours: number;
  frequencyCapDays: number;
  scale: string;
  /** `archived` (ADR-0089 §2) is absent on reasons stored before it: read as active. */
  lowRatingReasons: { id: Binary; text: string; archived?: boolean }[];
  lowRatingBellEnabled: boolean;
  /** ADR-0089 §3; absent on settings stored before it (read as PRODUCT_ADMIN). */
  reportMinimumRole?: string;
  /** ADR-0086 §11; absent on settings stored before the exclusion list (read as none). */
  excludedCompanyIds?: Binary[];
  excludedTopicIds?: Binary[];
  template: string | null;
}

const SatisfactionSurveySchema = new Schema<SatisfactionSurveyDoc>(
  {
    enabled: { type: Boolean, required: true },
    delayHours: { type: Number, required: true },
    frequencyCapDays: { type: Number, required: true },
    scale: { type: String, required: true },
    lowRatingReasons: {
      type: [{ id: { type: Schema.Types.UUID, required: true }, text: { type: String, required: true }, archived: { type: Boolean, required: false } }],
      required: true,
      default: [],
    },
    lowRatingBellEnabled: { type: Boolean, required: true },
    reportMinimumRole: { type: String, required: false },
    excludedCompanyIds: { type: [Schema.Types.UUID], required: false, default: undefined },
    excludedTopicIds: { type: [Schema.Types.UUID], required: false, default: undefined },
    template: { type: String, required: false, default: null },
  },
  { _id: false },
);

/**
 * ADR-0107 §15, §21: one level of the widget appearance as the kernel parser normalised it; a field left out inherits. The colour and logo groups are small,
 * fixed and written only from parsed options: mixed values, so their members stay exactly as written. The repository parses it again on read.
 */
export interface WidgetAppearanceDoc {
  colors?: { light?: Record<string, string>; dark?: Record<string, string> };
  radius?: number;
  font?: string;
  variant?: string;
  tasu?: boolean;
  seal?: boolean;
  theme?: string;
  logo?: { light?: string; dark?: string };
}

const WidgetAppearanceSchema = new Schema<WidgetAppearanceDoc>(
  {
    colors: { type: Schema.Types.Mixed, required: false },
    radius: { type: Number, required: false },
    font: { type: String, required: false },
    variant: { type: String, required: false },
    tasu: { type: Boolean, required: false },
    seal: { type: Boolean, required: false },
    theme: { type: String, required: false },
    logo: { type: Schema.Types.Mixed, required: false },
  },
  { _id: false, minimize: false },
);

export interface ReplySettingsDoc {
  undoWindowSeconds: number;
  senderName: string;
  signature: string | null;
  customerLanguage: string;
  /** ADR-0073 §3. Missing in the settings stored before it: read as `NONE`, no migration. */
  quoteMode?: string;
  /**
   * ADR-0087 §1: `MARKDOWN`, written with every signature this build stores. A signature without it is plain text of before, which migration
   * `2026-10-30-001-signature-markdown` escapes once and marks, so a second run changes nothing.
   */
  signatureFormat?: 'MARKDOWN';
}

/** One file of the signature (ADR-0087 §5): its bytes are in the attachment store, its facts in `product_signature_attachments`. */
export interface SignatureFileDoc {
  id: Binary;
  size: number;
}

const SignatureFileSchema = new Schema<SignatureFileDoc>({ id: { type: Schema.Types.UUID, required: true }, size: { type: Number, required: true } }, { _id: false });

const ReplySettingsSchema = new Schema<ReplySettingsDoc>(
  {
    undoWindowSeconds: { type: Number, required: true },
    senderName: { type: String, required: true },
    signature: { type: String, required: false, default: null },
    customerLanguage: { type: String, required: true },
    quoteMode: { type: String, required: false },
    signatureFormat: { type: String, required: false },
  },
  { _id: false },
);

const CustomerIdentitySchema = new Schema<CustomerIdentityDoc>(
  {
    issuer: { type: String, required: true },
    jwksUri: { type: String, required: false, default: null },
    publicKeys: { type: [CustomerPublicKeySchema], required: false, default: [] },
    algorithms: { type: [String], required: true },
    allowedOrigins: { type: [String], required: false, default: [] },
  },
  { _id: false },
);

export const ProductSchema = new Schema<ProductDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    prefix: { type: String, required: true },
    active: { type: Boolean, required: true },
    customerIdentity: { type: CustomerIdentitySchema, required: false, default: null },
    replySettings: { type: ReplySettingsSchema, required: false, default: null },
    signatureFiles: { type: [SignatureFileSchema], required: false, default: [] },
    acknowledgement: { type: AcknowledgementSchema, required: false, default: null },
    escalationNotice: { type: AcknowledgementSchema, required: false, default: null },
    satisfactionSurvey: { type: SatisfactionSurveySchema, required: false, default: null },
    brand: { type: WidgetAppearanceSchema, required: false, default: null },
    brandHighlight: { type: Schema.Types.Mixed, required: false, default: null },
    brandTasuCategory: { type: String, required: false, default: null },
    widget: { type: WidgetAppearanceSchema, required: false, default: null },
    publicPages: { type: PublicPagesSchema, required: false, default: null },
    widgetAppearance: { type: WidgetAppearanceSchema, required: false },
    receivesInternalRequests: { type: Boolean, required: false, default: false },
    mcpContent: {
      type: new Schema<McpContentDoc>(
        { conversation: { type: Boolean, required: false }, internalNotes: { type: Boolean, required: false }, escalationDialogue: { type: Boolean, required: false }, ticketData: { type: Boolean, required: false }, attachments: { type: Boolean, required: false } },
        { _id: false },
      ),
      required: false,
    },
    mcpActions: {
      type: new Schema<McpActionsDoc>(
        { reply: { type: Boolean, required: false }, editTicket: { type: Boolean, required: false }, internalNote: { type: Boolean, required: false }, escalate: { type: Boolean, required: false }, linearIssue: { type: Boolean, required: false } },
        { _id: false },
      ),
      required: false,
    },
    timeInStatusReport: { type: new Schema<TimeInStatusReportDoc>({ minimumRole: { type: String, required: true } }, { _id: false }), required: false, default: null },
    sla: { type: SlaSchema, required: false, default: null },
    slaPolicies: { type: SlaPoliciesSchema, required: false, default: null },
    slaTimeline: {
      type: new Schema<SlaTimelineDoc>(
        { enabledAt: { type: Date, required: false, default: null }, calendarHistory: { type: [{ _id: false, calendar: { type: Schema.Types.Mixed, required: true }, until: { type: Date, required: true } }], default: [] } },
        { _id: false, minimize: false },
      ),
      required: false,
      default: null,
    },
  },
  { collection: PRODUCTS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030), but the two that answer questions asked before any tenant is known.
// The list of products of a tenant, newest first.
ProductSchema.index({ tenantId: 1, _id: -1 });
// Ticket numbers are `{prefix}-{sequence}` (ADR-0018): two products of a tenant with one prefix would mint the same numbers. Unique per tenant
// (ADR-0030 §5); the unique index, not a read before the write, is what makes two concurrent creations of one prefix impossible.
export const PREFIX_INDEX_KEY = { tenantId: 1, prefix: 1 } as const;
ProductSchema.index(PREFIX_INDEX_KEY, { unique: true });
// ADR-0023, ADR-0030 §6: one customer token issuer belongs to one product IN THE WHOLE INSTALLATION, and ADR-0044: the preflight of a browser asks
// whether ANY active product allows an origin. Both are questions about every tenant, so the global directory answers them (its `customer_issuers`
// and `products` collections), never an index of this collection.
