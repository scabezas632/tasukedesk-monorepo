import type { ExternalCopy, ExternalCopySource } from '../../../privacy/application/ports/external-copies.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';

/** The mail threads of some tickets in the support mailboxes (ADR-0191 §7): Tasuke Desk may not delete them there. Found by the id of the ticket; no address is read. */
export class GmailExternalCopies implements ExternalCopySource {
  readonly destination = 'GMAIL';

  constructor(private readonly conversations: TenantScopedCollection<EmailConversationDoc>) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly ExternalCopy[]> {
    const conversations = await this.conversations.driver.find({ _id: { $in: ticketIds.map(toBinary) } }, { projection: { threads: 1 } });
    return conversations.flatMap(({ _id, threads }) => threads.map(() => ({ ticketId: fromBinary(_id) })));
  }
}
