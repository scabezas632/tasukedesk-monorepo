import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the identity context asks of the contacts context to tell a customer who they are (`GET /v1/me`): their own name, and nothing else (no e-mail, no company).
 * Contacts live in the contacts context, which implements this port; identity never imports its domain or its storage. `None` for a contact that does not exist.
 */
export interface ContactProfileReader {
  displayNameOf(contactId: string): Promise<Option<string>>;
}
