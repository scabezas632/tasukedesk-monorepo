import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import { missingCustomerFieldsOf } from './missing-customer-fields.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import { FIELD_REQUEST_LINK_TTL_MS } from './ports/field-request-link.js';
import type { FieldRequestLink } from './ports/field-request-link.js';
import type { FieldRequest, FieldRequestLog } from './ports/field-request.log.js';

/** What a reply that asks for the missing fields needs when it leaves (ADR-0145 §8). */
export interface ReplyFieldRequestDeps {
  readonly customFields: Pick<CustomFieldFormDirectory, 'formOf'>;
  readonly log: Pick<FieldRequestLog, 'record'>;
  readonly link: FieldRequestLink;
}

/** The request a reply makes of the customer, and the link its e-mail carries. The link is never logged, and only a hash of its token is stored. */
export interface ReplyFieldRequest {
  readonly request: FieldRequest;
  readonly link: string;
}

/**
 * ADR-0145 §8: what the e-mail of a reply that asks for the missing fields leaves with, decided when it leaves: the required fields the customer has not given by then,
 * under the id the reply keeps for this send, so every attempt of the send carries the link of the same request. It writes nothing: the request exists once the e-mail left.
 */
export async function replyFieldRequestOf(
  deps: ReplyFieldRequestDeps,
  input: { readonly id: string; readonly ticket: Pick<TicketSnapshot, 'id' | 'contactId' | 'productId' | 'topicId' | 'customFields'>; readonly tenantId: TenantId; readonly now: Date },
): Promise<ReplyFieldRequest | 'NOTHING_MISSING' | 'LINK_UNAVAILABLE'> {
  const { id, ticket, tenantId, now } = input;
  if (!deps.link.canIssue) return 'LINK_UNAVAILABLE';
  const missing = await missingCustomerFieldsOf(deps.customFields, ticket);
  if (missing.length === 0) return 'NOTHING_MISSING';
  const expiresAt = new Date(now.getTime() + FIELD_REQUEST_LINK_TTL_MS);
  return {
    request: { id, ticketId: ticket.id, contactId: ticket.contactId, ruleId: null, fieldIds: missing.map((field) => field.fieldId), requestedAt: now, expiresAt },
    link: await deps.link.linkFor({ requestId: id, tenantId, expiresAt }),
  };
}
