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
  'contacts.contact-details-changed': z.strictObject({ contactId: id }),
  'contacts.contact-company-changed': z.strictObject({ contactId: id, from: id.nullable(), to: id.nullable() }),
  /** ADR-0061 §8: a reply to the contact's current address bounced. The code (`reason`) only: never the address. */
  'contacts.contact-address-bounced': z.strictObject({ contactId: id, reason: bounceCodeSchema }),
  /** ADR-0061 §8: the flag was cleared (an authenticated e-mail from the address, or a new address); `reason` is the code it had. */
  'contacts.contact-address-bounce-cleared': z.strictObject({ contactId: id, reason: bounceCodeSchema }),
} as const;
