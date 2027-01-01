import { z } from 'zod';
import { bounceCodeSchema } from './ticketing-events.js';

const id = z.uuid();
/**
 * A company e-mail domain, in the one form it is stored: lower case ASCII (punycode for an internationalized name), at
 * least two labels, no trailing dot. Bounded on purpose, so the audit trail can keep it without ever keeping free text.
 */
const domain = z
  .string()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/);

/**
 * ADR-0092 §1: why the company of a contact changed, as a code (never a name nor an address). `COMPANY_CLAIM`: the `company` claim of a product's token
 * (ADR-0032); `EMAIL_DOMAIN`: the contact resolution found the company by the domain of the address (step 3); `CONTACT_LINK`: an admin linked or unlinked
 * the contact (ADR-0032 «Administración»); `TICKET_LINK`: the link made from a ticket (ADR-0041); `DOMAIN_ADDED`: the domain of the address was added to a
 * company (ADR-0092 §1), the only one ticketing reacts to.
 */
export const contactCompanyChangeReasonSchema = z.enum(['COMPANY_CLAIM', 'EMAIL_DOMAIN', 'CONTACT_LINK', 'TICKET_LINK', 'DOMAIN_ADDED']);
export type ContactCompanyChangeReason = z.infer<typeof contactCompanyChangeReasonSchema>;

const contactCompanyChanged = { contactId: id, from: id.nullable(), to: id.nullable() };

/**
 * Payload contract of the contacts events (outbox, ADR-0021). Strict on purpose: a contact's e-mail, name and external user
 * id are personal data and a company name is free text, so a key that is not listed here makes the outbox mapper refuse
 * the event (golden rule 7). Events carry ids; the only text is a company domain, which is bounded by its pattern.
 */
export const contactsEventSchemas = {
  'contacts.company-created': z.strictObject({ companyId: id }),
  /** A platform admin renamed the company. The name is free text, so neither the old nor the new one travels. */
  'contacts.company-renamed': z.strictObject({ companyId: id }),
  'contacts.company-domain-added': z.strictObject({ companyId: id, domain }),
  /** A platform admin took a domain out of the company. Contacts already linked to the company stay linked; the domain is bounded by its pattern, so the audit trail can keep it. */
  'contacts.company-domain-removed': z.strictObject({ companyId: id, domain }),
  'contacts.contact-created': z.strictObject({ contactId: id, companyId: id.nullable() }),
  'contacts.contact-identity-linked': z.strictObject({ contactId: id, productId: id }),
  /** ADR-0116 §3: the contact got an identity at a product group (its widget's token). The ids only: never the group's external user id, which is personal data. */
  'contacts.contact-group-identity-linked': z.strictObject({ contactId: id, groupId: id }),
  'contacts.contact-details-changed': z.strictObject({ contactId: id }),
  /** `reason` is optional here: the schemaVersion 1 rows still in the outbox (retained, ADR-0021) have none. schemaVersion 2 requires it (below). */
  'contacts.contact-company-changed': z.strictObject({ ...contactCompanyChanged, reason: contactCompanyChangeReasonSchema.optional() }),
  /** ADR-0061 §8: a reply to the contact's current address bounced. The code (`reason`) only: never the address. */
  'contacts.contact-address-bounced': z.strictObject({ contactId: id, reason: bounceCodeSchema }),
  /** ADR-0061 §8: the flag was cleared (an authenticated e-mail from the address, or a new address); `reason` is the code it had. */
  'contacts.contact-address-bounce-cleared': z.strictObject({ contactId: id, reason: bounceCodeSchema }),
  /** ADR-0191 §5: the privacy officer froze the data of the contact, or stopped freezing them: nobody uses them in between. */
  'contacts.contact-frozen': z.strictObject({ contactId: id }),
  'contacts.contact-unfrozen': z.strictObject({ contactId: id }),
  /**
   * ADR-0092 §3, §5: the organization admin dismissed a suggestion of a company (it is no longer suggested), or restored it. By the id of the suggestion only: a
   * suggested domain belongs to no company yet and may be a person's own, so it never travels in an event.
   */
  'contacts.company-suggestion-dismissed': z.strictObject({ suggestionId: id }),
  'contacts.company-suggestion-restored': z.strictObject({ suggestionId: id }),
} as const;

/** ADR-0092 §1: the contacts events as schemaVersion 2 writes them; only the change of company has a version 2, and it requires its reason. */
export const contactsEventSchemasV2 = {
  'contacts.contact-company-changed': z.strictObject({ ...contactCompanyChanged, reason: contactCompanyChangeReasonSchema }),
} as const satisfies Partial<Record<keyof typeof contactsEventSchemas, z.ZodType>>;
