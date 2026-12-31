import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { attachmentScanStatusSchema } from './tickets.js';

const id = z.uuid();

/**
 * What an administrator reads of a product (ADR-0017): its name, its immutable prefix (ADR-0018), whether it takes tickets and HOW it verifies its customers (ADR-0023): the
 * issuer of their tokens, where the keys are (`keySource`: the HOST that publishes the key set, or the ids of the keys the product configured, ADR-0044) and the algorithms,
 * `null` until a PRODUCT_ADMIN configures it. `jwksHost` is empty for configured keys: there is no host. A response schema is an allowlist: the URL of the key set (its query
 * string may hold a secret) and the material of a key are not declared, so they never leave, whatever a use case hands over.
 */
export const productSchema = z
  .object({
    id,
    name: z.string(),
    prefix: z.string(),
    active: z.boolean(),
    customerIdentity: z
      .object({
        issuer: z.string(),
        keySource: z.enum(['JWKS', 'PUBLIC_KEYS']),
        jwksHost: z.string(),
        publicKeyIds: z.array(z.string()),
        algorithms: z.array(z.string()),
        /** ADR-0044: the origins whose pages may use the widget of the product. */
        allowedOrigins: z.array(z.string()),
      })
      .nullable(),
  })
  .meta({ id: 'Product' });
export type Product = z.infer<typeof productSchema>;

/** The page of `GET /v1/products`: the products the caller may read, newest first. STRICT: a parameter nobody declared is refused, not ignored. */
export const listProductsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

/** One page of `GET /v1/products`: the products, newest first, and where the next page begins (`null` when this one was the last). */
export const productListSchema = z.object({ items: z.array(productSchema), nextCursor: z.string().nullable() }).meta({ id: 'ProductList' });
export type ProductList = z.infer<typeof productListSchema>;

/**
 * `POST /v1/products` (ADR-0017, ADR-0018): a platform admin creates a product with a name and an immutable prefix of two to five capital letters, which numbers its
 * tickets (`IBU-1042`). STRICT on purpose: the id, the statuses, the first workflow, the help desk and the SLA defaults are the system's (`CreateProduct` seeds them in one transaction), so nothing else
 * rides along. The name is trimmed as the domain keeps it; `apps/api/test/products-contract-limits.spec.ts` ties both limits to the domain's. The reserved prefix `TRI` is the
 * domain's to refuse (INVALID_PRODUCT_DATA).
 */
export const createProductRequestSchema = z
  .strictObject({
    name: z.string().trim().normalize('NFC').min(1).max(100),
    prefix: z.string().regex(/^[A-Z]{2,5}$/),
    /** ADR-0058 §8: the IANA zone of the product's SLA calendar (e.g. `America/Santiago`). Required; an unknown zone is INVALID_PRODUCT_DATA. */
    timeZone: z.string().min(1).max(64).meta({ description: 'IANA time zone of the SLA calendar of the product, e.g. America/Santiago.' }),
    /**
     * ADR-0030 section 4: whether the creator becomes PRODUCT_ADMIN of the product and a member of its seeded level-1 help desk («Mesa de ayuda»).
     * Optional; absent means `true`. The help desk is seeded either way.
     */
    ownerMembership: z.boolean().optional().meta({ description: 'Whether the creator becomes PRODUCT_ADMIN of the product and a member of its seeded help desk. Default true.' }),
  })
  .meta({ id: 'CreateProductRequest' });
export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;

/**
 * `PUT /v1/products/:productId/name`: the tenant admin or the PRODUCT_ADMIN of the product renames it, with the rules of the name at creation (trimmed, one Unicode form,
 * 1 to 100 characters; `apps/api/test/products-contract-limits.spec.ts` ties the limit to the domain's). STRICT: only the name changes; the prefix never does (ADR-0018).
 */
export const renameProductRequestSchema = z.strictObject({ name: z.string().trim().normalize('NFC').min(1).max(100) }).meta({ id: 'RenameProductRequest' });
export type RenameProductRequest = z.infer<typeof renameProductRequestSchema>;

/** What creating a product answers: its id. */
export const productCreatedSchema = z.object({ id }).meta({ id: 'ProductCreated' });

const usageCount = z.object({ count: z.int().min(0), capped: z.boolean() });
const erasedCount = z.int().min(0);

/**
 * `GET /v1/products/:productId/usages` (ADR-0115 §3): what relates a product, for the delete dialog of the tenant admin. The tickets that have it (any state) and the
 * escalations that reach one of its teams block a delete (each counted up to a limit: `capped` says there are more), and so does `active` (deactivate it first). `toDelete` counts what a delete takes with it, by
 * kind: counts only (the quick replies include personal ones, never a title; the contacts are those the product alone knows and that have no ticket, never an address). `agentsLosingRole` are
 * the agents that hold a role in the product: they stay, without it. A response schema is an allowlist.
 */
export const productUsagesSchema = z
  .object({
    productId: id,
    /** An active product is not deleted (409 `PRODUCT_ACTIVE`): it is deactivated first. */
    active: z.boolean(),
    tickets: usageCount,
    escalations: usageCount,
    toDelete: z.object({
      teams: erasedCount,
      statuses: erasedCount,
      topics: erasedCount,
      tags: erasedCount,
      workflowVersions: erasedCount,
      slaPolicies: erasedCount,
      automationRules: erasedCount,
      cannedResponses: erasedCount,
      /** ADR-0192 §7: its report dashboards. Optional for a reader of an older API. */
      reportDashboards: erasedCount.optional(),
      /** ADR-0170 §1: the articles of the academy, with their versions. Optional for a reader of an older API. */
      articles: erasedCount.optional(),
      /** ADR-0170 §5: its courses. Optional for the same reason. */
      courses: erasedCount.optional(),
      /** ADR-0177 §3: its paths of courses. */
      learningPaths: erasedCount.optional(),
      /** ADR-0170 §7: the certificates it gave, annulled ones included. Optional for the same reason. */
      certificates: erasedCount.optional(),
      contacts: erasedCount,
      mailboxes: erasedCount,
      apiKeys: erasedCount,
      signatureFiles: erasedCount,
      widgetLogos: erasedCount,
    }),
    /** ADR-0116 §10: how many aliases of the product groups point at the product, removed as it leaves its groups. Optional for a reader of an older API. */
    groupAliases: erasedCount.optional(),
    agentsLosingRole: z.array(z.object({ id, name: z.string() })),
  })
  .meta({ id: 'ProductUsages' });
export type ProductUsages = z.infer<typeof productUsagesSchema>;
export type ProductCreated = z.infer<typeof productCreatedSchema>;

/** The asymmetric algorithms a product's customer tokens may use (ADR-0023); `apps/api/test/products-contract-limits.spec.ts` ties it to the domain's. */
const customerTokenAlgorithm = z.enum(['RS256', 'ES256', 'EdDSA']);

/**
 * A public key the product configures instead of a key set URL (ADR-0023 "clave pública configurada", built by ADR-0044), as a JWK: `kid` and `kty` and the public members
 * of its kind. Loose on purpose, so a JWK exported by a tool (`alg`, `use`, `key_ops`...) is accepted as it is; the domain keeps the public members only and REFUSES a key
 * with a private member (`d`, a symmetric `k`...) with INVALID_CUSTOMER_IDENTITY naming `publicKeys`, never repeating a key.
 */
const customerPublicKey = z
  .looseObject({
    kid: z.string().min(1).max(64),
    kty: z.string().min(1).max(8),
    crv: z.string().max(16).optional(),
    x: z.string().max(128).optional(),
    y: z.string().max(128).optional(),
    n: z.string().max(1400).optional(),
    e: z.string().max(16).optional(),
  })
  .meta({ id: 'CustomerPublicKey' });

/**
 * `PUT /v1/products/:productId/customer-identity` (ADR-0023, ADR-0032, ADR-0044): how the product proves who its customers are, by a PRODUCT_ADMIN of it: the issuer of its
 * tokens, where its public keys are (a key set URL, `jwksUri`, OR one to five keys, `publicKeys`, for a rotation: exactly one of the two) and which algorithms it signs with
 * (left out: all of them). It replaces what was configured. STRICT at the top. The wire only bounds the texts: what an issuer, a URL or a key IS (https, a public name, a
 * public key of an allowed kind) belongs to the domain, which answers INVALID_CUSTOMER_IDENTITY naming the field (`keySource` for none or both) and never the value.
 */
export const configureCustomerIdentityRequestSchema = z
  .strictObject({
    issuer: z.string().min(1).max(255),
    jwksUri: z.string().min(1).max(2048).optional(),
    publicKeys: z.array(customerPublicKey).min(1).max(5).optional(),
    algorithms: z.array(customerTokenAlgorithm).min(1).max(3).optional(),
    /** ADR-0044: up to twenty exact origins (`https://host[:port]`, http only on loopback) whose pages may use the widget; left out, none. The domain judges each. */
    allowedOrigins: z.array(z.string().max(300)).max(20).optional(),
  })
  .meta({ id: 'ConfigureCustomerIdentityRequest' });
export type ConfigureCustomerIdentityRequest = z.infer<typeof configureCustomerIdentityRequestSchema>;

/** How a reply leaves (ADR-0048 §8, decision P4): «agent · product» (default) or the owner team's name only. The address is always the product's mailbox. */
const senderNameOption = z.enum(['AGENT_AND_PRODUCT', 'PRODUCT_ONLY']).meta({ id: 'SenderNameOption' });
/** The language of the system texts the customer reads (ADR-0048 §8). */
const customerLanguage = z.enum(['es', 'en']).meta({ id: 'CustomerLanguage' });
/** What a reply quotes (ADR-0073 §3): nothing (the default), or the last customer message without its signature nor its quoted history. */
const quoteMode = z.enum(['NONE', 'LAST_CUSTOMER_MESSAGE']).meta({ id: 'QuoteMode' });
/** The undo window (ADR-0008) in whole seconds: 0 disables it, a minute at most. */
const undoWindowSeconds = z.number().int().min(0).max(60);
/**
 * The signature is markdown of the closed subset of ADR-0087 §2 (`message-markdown`) with smart fields (`{{agent.displayName}}`, `{{product.name}}`, `{{team.name}}`,
 * `{{ticket.number}}`) where text goes, and images only of its own files (`![alt](attachment:<id>)`, ADR-0087 §5); the domain refuses anything else, naming the reason.
 * Its limit is on the stored markdown (ADR-0087 §1), in CHARACTERS, the code points of the trimmed NFC text (the unit of `characterCount` in the domain and of Zod's
 * `.max()`): never UTF-16 units, so an emoji counts once and an accent typed in two parts counts once. Twice the 1,000 of the plain signature (assumption A3).
 */
export const MAX_SIGNATURE_LENGTH = 2000;
const signature = z.string().trim().normalize('NFC').max(MAX_SIGNATURE_LENGTH);

/**
 * `GET /v1/products/:productId/reply-settings` (ADR-0008, ADR-0048 §8): how the replies of a product leave, read by every agent with a role in it: the undo window, the sender
 * name option, the signature template (`null`: none), the customer's language and what a reply quotes (ADR-0073 §3). The defaults until a PRODUCT_ADMIN configures them.
 * Configuration, not personal data.
 */
export const replySettingsSchema = z
  .object({ undoWindowSeconds, senderName: senderNameOption, signature: z.string().nullable(), customerLanguage, quoteMode })
  .meta({ id: 'ReplySettings' });
export type ReplySettings = z.infer<typeof replySettingsSchema>;

/**
 * `PUT /v1/products/:productId/reply-settings`: the PRODUCT_ADMIN replaces them, all at once. STRICT. The wire bounds the signature; whether its smart fields exist, whether
 * it is markdown of the subset and whether its images are its own files is the domain's to say (422 `INVALID_REPLY_SETTINGS` naming `signature` and a fixed `reason`:
 * `UNKNOWN_FIELD`, `MALFORMED`, `TOO_LONG`, `FIELD_OUTSIDE_TEXT`, `ATTACHMENT_NOT_LISTED` or a rejection of the subset such as `HTML_NOT_ALLOWED` or `IMAGE_ALT_REQUIRED`; never the text). An empty signature is none. `quoteMode` (ADR-0073 §3) may be left out: a
 * client that predates it keeps the product's current mode.
 */
export const configureReplySettingsRequestSchema = z
  .strictObject({ undoWindowSeconds, senderName: senderNameOption, signature: signature.nullable(), customerLanguage, quoteMode: quoteMode.optional() })
  .meta({ id: 'ConfigureReplySettingsRequest' });
export type ConfigureReplySettingsRequest = z.infer<typeof configureReplySettingsRequestSchema>;

/** ADR-0087 §5 and assumption A6: a signature has at most three files of its own, of at most 1 MiB each, only raster images a browser draws. */
export const MAX_SIGNATURE_ATTACHMENTS = 3;
export const MAX_SIGNATURE_ATTACHMENT_BYTES = 1024 * 1024;

/**
 * One file of the signature (ADR-0087 §5): its id (what the template references as `attachment:<id>`), the name it was uploaded with, its size and what the scanner said.
 * `POST /v1/products/:productId/reply-settings/signature-attachments` answers it (201). Never its hash nor where its bytes are.
 */
export const signatureAttachmentSchema = z
  .object({ id, fileName: z.string(), size: z.number().int().min(0), scanStatus: attachmentScanStatusSchema })
  .meta({ id: 'SignatureAttachment' });
export type SignatureAttachment = z.infer<typeof signatureAttachmentSchema>;

/** `GET /v1/products/:productId/reply-settings/signature-attachments`: the files of the signature, in the order they were added, for its PRODUCT_ADMIN. */
export const signatureAttachmentListSchema = z.object({ items: z.array(signatureAttachmentSchema) }).meta({ id: 'SignatureAttachmentList' });
export type SignatureAttachmentList = z.infer<typeof signatureAttachmentListSchema>;

/** ADR-0050 §2: the body of the acknowledgement, in CHARACTERS (code points of the trimmed NFC text), as the domain counts. */
export const MAX_ACKNOWLEDGEMENT_LENGTH = 2000;
/**
 * The acknowledgement is plain text whose only fields are `{{ticket.number}}`, `{{ticket.subject}}` and `{{product.name}}`; the domain refuses any other one
 * (422 `INVALID_ACKNOWLEDGEMENT_SETTINGS`), never repeating the text.
 */
const acknowledgementTemplate = z.string().trim().normalize('NFC').max(MAX_ACKNOWLEDGEMENT_LENGTH);

/**
 * `GET /v1/products/:productId/acknowledgement` (ADR-0050 §1-3): whether new e-mail tickets of the product get an acknowledgement (off until a PRODUCT_ADMIN turns it on),
 * its template (`null`: none saved) and the default text in the language of the product's customer, which the panel offers to start from. Configuration, not personal data.
 */
export const acknowledgementSettingsSchema = z
  .object({ enabled: z.boolean(), template: z.string().nullable(), defaultTemplate: z.string() })
  .meta({ id: 'AcknowledgementSettings' });
export type AcknowledgementSettings = z.infer<typeof acknowledgementSettingsSchema>;

/**
 * `PUT /v1/products/:productId/acknowledgement`: the PRODUCT_ADMIN replaces it. STRICT. Turning it on needs a template (422 `INVALID_ACKNOWLEDGEMENT_SETTINGS`); an empty
 * template is none.
 */
export const configureAcknowledgementRequestSchema = z
  .strictObject({ enabled: z.boolean(), template: acknowledgementTemplate.nullable() })
  .meta({ id: 'ConfigureAcknowledgementRequest' });
export type ConfigureAcknowledgementRequest = z.infer<typeof configureAcknowledgementRequestSchema>;

/** ADR-0053 §2: the body of the escalation notice, in CHARACTERS (code points of the trimmed NFC text), as the acknowledgement's. */
export const MAX_ESCALATION_NOTICE_LENGTH = 2000;
/**
 * The escalation notice is plain text whose only fields are `{{ticket.number}}`, `{{product.name}}` and `{{contact.firstName}}`; the domain refuses any other one
 * (422 `INVALID_ESCALATION_NOTICE_SETTINGS`), never repeating the text.
 */
const escalationNoticeTemplate = z.string().trim().normalize('NFC').max(MAX_ESCALATION_NOTICE_LENGTH);

/**
 * `GET /v1/products/:productId/escalation-notice` (ADR-0053 §1-3): whether the customer of an e-mail ticket is told that it was escalated (off until a PRODUCT_ADMIN
 * turns it on), its template (`null`: none saved) and the suggested text in the language of the product's customer. Configuration, not personal data.
 */
export const escalationNoticeSettingsSchema = z
  .object({ enabled: z.boolean(), template: z.string().nullable(), defaultTemplate: z.string() })
  .meta({ id: 'EscalationNoticeSettings' });
export type EscalationNoticeSettings = z.infer<typeof escalationNoticeSettingsSchema>;

/**
 * `PUT /v1/products/:productId/escalation-notice`: the PRODUCT_ADMIN replaces it. STRICT. Turning it on needs a template (422 `INVALID_ESCALATION_NOTICE_SETTINGS`);
 * an empty template is none.
 */
export const configureEscalationNoticeRequestSchema = z
  .strictObject({ enabled: z.boolean(), template: escalationNoticeTemplate.nullable() })
  .meta({ id: 'ConfigureEscalationNoticeRequest' });
export type ConfigureEscalationNoticeRequest = z.infer<typeof configureEscalationNoticeRequestSchema>;
