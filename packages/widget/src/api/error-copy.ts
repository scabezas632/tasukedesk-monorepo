import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { MessageKey } from '../i18n/messages.js';

/** Codes with copy of their own. Anything else the API may answer is `UNKNOWN` to the customer. */
const BY_CODE: Readonly<Record<string, MessageKey>> = {
  CUSTOMER_AUTHENTICATION_FAILED: 'errors.CUSTOMER_AUTHENTICATION_FAILED',
  CUSTOMER_IDENTITY_UNAVAILABLE: 'errors.CUSTOMER_IDENTITY_UNAVAILABLE',
  TICKET_NOT_FOUND: 'errors.TICKET_NOT_FOUND',
  CONVERSATION_CLOSED: 'errors.CONVERSATION_CLOSED',
  PRODUCT_NOT_ACCEPTING_TICKETS: 'errors.PRODUCT_NOT_ACCEPTING_TICKETS',
  VALIDATION_FAILED: 'errors.VALIDATION_FAILED',
  INVALID_TICKET_DATA: 'errors.VALIDATION_FAILED',
  INVALID_MESSAGE_DATA: 'errors.VALIDATION_FAILED',
  RATE_LIMITED: 'errors.RATE_LIMITED',
  // ADR-0116 §9: an alias the group no longer offers, or a topic no longer under it (ADR-0042), since the form was read.
  ALIAS_NOT_AVAILABLE: 'errors.TOPIC_NOT_AVAILABLE',
  TOPIC_NOT_AVAILABLE: 'errors.TOPIC_NOT_AVAILABLE',
  // ADR-0118 §3: custom field values refused; the form puts each one it shows beside its field, and says the rest with these.
  CUSTOM_FIELD_INVALID: 'errors.CUSTOM_FIELD_INVALID',
  CUSTOM_FIELD_NOT_AVAILABLE: 'errors.CUSTOM_FIELD_NOT_AVAILABLE',
  // ADR-0072 §8: a file whose retention ran out since the thread was read; a file that is no longer offered reads the same.
  ATTACHMENT_EXPIRED: 'errors.ATTACHMENT_UNAVAILABLE',
  ATTACHMENT_NOT_FOUND: 'errors.ATTACHMENT_UNAVAILABLE',
  // ADR-0170 §4: an article archived since it was offered, or a product that no longer offers them.
  ARTICLE_NOT_FOUND: 'errors.ARTICLE_NOT_FOUND',
  // ADR-0111: a file of the message that can no longer go with it (taken, or held by the antivirus), or files beyond what a message may carry.
  ATTACHMENT_NOT_AVAILABLE: 'errors.ATTACHMENT_UNAVAILABLE',
  ATTACHMENT_TOO_LARGE: 'errors.ATTACHMENTS_LIMIT',
  TOO_MANY_ATTACHMENTS: 'errors.ATTACHMENTS_LIMIT',
};

/**
 * The copy for a failure, chosen by the Problem Details `code`, never by its `title` or `detail` (ADR-0014). A closed conversation
 * with the fixed `reason` `MOVED` is a request moved to another product, which has copy of its own (ADR-0095 section 7).
 */
export function errorKeyOf(error: unknown): MessageKey {
  if (error instanceof TasukeNetworkError) return 'errors.NETWORK';
  if (error instanceof TasukeApiError) return error.code === 'CONVERSATION_CLOSED' && error.reason === 'MOVED' ? 'errors.CONVERSATION_MOVED' : (BY_CODE[error.code] ?? 'errors.UNKNOWN');
  return 'errors.UNKNOWN';
}
