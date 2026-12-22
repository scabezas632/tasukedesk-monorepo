import { z } from 'zod';
import { publicPageOptionSchema } from './public-pages.js';
import { brandOptionSchema } from './widget-appearance.js';
import { optionalMcpTicketActionsShape } from './mcp-actions.js';

const id = z.uuid();
/** 2 to 5 uppercase letters, `TRI` reserved for triage tickets (ADR-0018). */
const prefix = z.string().regex(/^[A-Z]{2,5}$/).refine((value) => value !== 'TRI');
/** The rung of the support chain (ADR-0019): an integer from 1, where 1 is the help desk. */
const level = z.number().int().min(1);
/** Ids that name each item once (the aliases of a group). */
const distinctIds = z.array(id).refine((ids) => new Set(ids).size === ids.length);

/**
 * Payload contract of the products events (outbox, ADR-0021). Strict on purpose: a key that is not listed here, such
 * as a product or team name (free text chosen by an admin), makes the outbox mapper refuse the event (golden rule 7).
 */
export const productsEventSchemas = {
  'products.product-created': z.strictObject({ productId: id, prefix }),
  /** The product was renamed: which one, never the old or the new name. The prefix never changes (ADR-0018). */
  'products.product-renamed': z.strictObject({ productId: id }),
  /** ADR-0115 §4: the product stopped (deactivated) or resumed (reactivated) taking tickets and authenticating customers: which one, ids only. */
  'products.product-deactivated': z.strictObject({ productId: id }),
  'products.product-reactivated': z.strictObject({ productId: id }),
  /** ADR-0115 §3: the product, without tickets, was deleted for good with everything that existed only for it: which one, ids only. */
  'products.product-deleted': z.strictObject({ productId: id }),
  'products.team-created': z.strictObject({ teamId: id, productId: id, level }),
  'products.team-level-changed': z.strictObject({ teamId: id, productId: id, from: level, to: level }),
  /** The team was renamed: ids only, never a name. */
  'products.team-renamed': z.strictObject({ teamId: id, productId: id }),
  'products.team-member-added': z.strictObject({ teamId: id, productId: id, agentId: id }),
  'products.team-member-removed': z.strictObject({ teamId: id, productId: id, agentId: id }),
  /** ADR-0023: the issuer, the key set URL and the algorithms are configuration; the audit trail keeps who changed them and when, not what they are. */
  'products.customer-identity-configured': z.strictObject({ productId: id }),
  /** ADR-0048 §8: a PRODUCT_ADMIN changed how the replies of the product leave (window, sender name, signature, language): that it changed, never what it is. */
  'products.reply-settings-configured': z.strictObject({ productId: id }),
  /** ADR-0050 §1: a PRODUCT_ADMIN changed the acknowledgement of new e-mail tickets (on/off, template): that it changed, never the text. */
  'products.acknowledgement-configured': z.strictObject({ productId: id }),
  /** ADR-0053 §1: a PRODUCT_ADMIN changed the notice to the customer of an escalated ticket (on/off, template): that it changed, never the text. */
  'products.escalation-notice-configured': z.strictObject({ productId: id }),
  /** ADR-0086 §1: a PRODUCT_ADMIN changed CSAT survey settings (on/off, delay, cap, scale, reasons, bell, template): that it changed, never the text. */
  'products.satisfaction-survey-configured': z.strictObject({ productId: id }),
  /** ADR-0107 §17: a PRODUCT_ADMIN changed the product's widget appearance (colours, radius, font, variant, flags, theme, logos): that it changed, never the values. */
  'products.widget-appearance-configured': z.strictObject({ productId: id }),
  /** ADR-0163 §4: a PRODUCT_ADMIN changed the product's brand: which options, never the values. */
  'products.brand-configured': z.strictObject({ productId: id, options: z.array(brandOptionSchema).min(1) }),
  /** ADR-0163 §4: a PRODUCT_ADMIN changed the product's public pages: which options, never the values nor a text. */
  'products.public-pages-configured': z.strictObject({ productId: id, options: z.array(publicPageOptionSchema).min(1) }),
  /** ADR-0110 §1: a PRODUCT_ADMIN turned on or off whether the product receives internal requests: that it changed, as every setting of a product. */
  'products.internal-requests-configured': z.strictObject({ productId: id }),
  /** ADR-0153 §5: a TENANT_ADMIN, or a PRODUCT_ADMIN the organization delegates it to, changed whether MCP clients may reply to the tickets of the product and (ADR-0156 §8) whether they may edit them, add internal notes, escalate them and create their Linear issue: the five switches as they are now (the four of ADR-0156 are absent in an event of before it, which reads as off). */
  'products.mcp-actions-configured': z.strictObject({ productId: id, reply: z.boolean(), ...optionalMcpTicketActionsShape }),
  /**
   * ADR-0104 §7: a TENANT_ADMIN, or a PRODUCT_ADMIN the organization delegates it to, changed the kinds of ticket content the product lets MCP clients receive:
   * the five flags as they are now (flags, never content; `attachments` is absent in an event of before ADR-0157, which reads as off).
   */
  'products.mcp-content-configured': z.strictObject({ productId: id, conversation: z.boolean(), internalNotes: z.boolean(), escalationDialogue: z.boolean(), ticketData: z.boolean(), attachments: z.boolean().optional() }),
  /** ADR-0114 decision 12: a PRODUCT_ADMIN changed the minimum role that reads the time in status report of the product: that it changed, never the role. */
  'products.time-in-status-report-configured': z.strictObject({ productId: id }),
  /** ADR-0058: a PRODUCT_ADMIN changed the SLA of the product (on/off, calendar, targets, ON_HOLD pause): that it changed, never what it is. */
  'products.sla-configured': z.strictObject({ productId: id }),
  /** ADR-0060: SLA policies of a product. Ids only: the name of a policy and its targets are configuration the audit trail does not keep. */
  'products.sla-policy-created': z.strictObject({ productId: id, policyId: id }),
  'products.sla-policy-updated': z.strictObject({ productId: id, policyId: id }),
  /** §8.2: the companies assigned to it fall back to `defaultPolicyId`. */
  'products.sla-policy-deleted': z.strictObject({ productId: id, policyId: id, defaultPolicyId: id }),
  'products.default-sla-policy-changed': z.strictObject({ productId: id, policyId: id, previousPolicyId: id }),
  /** §3: a company of the organization is assigned a policy of the product; `policyId` null clears the assignment (the default applies). Ids only (golden rule 7). */
  'products.company-sla-policy-assigned': z.strictObject({ productId: id, companyId: id, policyId: id.nullable() }),
  /**
   * ADR-0072 §9, ADR-0087 §5: the retention of these files the product's signature had dropped ran out (counted from their detachment) and their content and
   * names were deleted, by the system. One event per product and run of the purge: the files by id, how many and their bytes. Never a file name nor a SHA-256.
   */
  'products.signature-attachments-expired': z.strictObject({
    productId: id,
    attachmentIds: z.array(id).min(1),
    count: z.number().int().min(1),
    bytes: z.number().int().min(0),
  }),
  /**
   * ADR-0116: the product groups of the organization (one widget for several products). Ids only: the group's name, its customer identity, its widget options and
   * the labels of its aliases are configuration written by a TENANT_ADMIN, never in the audit trail (golden rule 7).
   */
  'products.product-group-created': z.strictObject({ groupId: id }),
  'products.product-group-renamed': z.strictObject({ groupId: id }),
  'products.product-group-deleted': z.strictObject({ groupId: id }),
  'products.product-group-member-added': z.strictObject({ groupId: id, productId: id }),
  /** §10: the member's aliases in the group leave with it, by id (none when it had none), so the automation rules that name them pause (§14). */
  'products.product-group-member-removed': z.strictObject({ groupId: id, productId: id, removedAliasIds: distinctIds }),
  /** §1: that the group's customer identity changed, never its issuer, keys, algorithms or origins (as ADR-0023 for a product). */
  'products.product-group-customer-identity-configured': z.strictObject({ groupId: id }),
  /** §5: that the group's own widget options changed, never the values. */
  'products.product-group-widget-appearance-configured': z.strictObject({ groupId: id }),
  /** §6: the alias names its product and its level-1 topic, never the label the customer reads. */
  'products.product-group-alias-added': z.strictObject({ groupId: id, aliasId: id, productId: id, topicId: id }),
  'products.product-group-alias-renamed': z.strictObject({ groupId: id, aliasId: id }),
  'products.product-group-alias-removed': z.strictObject({ groupId: id, aliasId: id }),
  /** §6: the whole new order, every alias once; a reorder that changes something moves at least two. */
  'products.product-group-aliases-reordered': z.strictObject({ groupId: id, aliasIds: distinctIds.min(2) }),
} as const;
