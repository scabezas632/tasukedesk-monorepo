import type { ExternalCopySource, FoundCopy, TextsWanted } from '../../../privacy/application/ports/external-copies.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductMailboxDirectory } from '../../application/ports/product-mailbox.directory.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';

/**
 * The mail of some tickets in the support mailboxes (ADR-0191 §7), one for each mailbox: Tasuke Desk may not delete it there. Found by the id of the ticket; no address of a
 * customer is read. Gmail documents no link to a thread by its id: the mail is found in the mailbox by the number of the ticket or by who wrote it.
 */
export class GmailExternalCopies implements ExternalCopySource {
  readonly destination = 'GMAIL';

  constructor(
    private readonly conversations: TenantScopedCollection<EmailConversationDoc>,
    private readonly mailboxes: Pick<ProductMailboxDirectory, 'addressOf'>,
  ) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]> {
    const conversations = await this.conversations.driver.find({ _id: { $in: ticketIds.map(toBinary) } }, { projection: { threads: 1 } });
    const found = conversations.flatMap(({ _id, threads }) => [...new Set(threads.map(({ mailboxId }) => fromBinary(mailboxId)))].map((mailboxId) => ({ ticketId: fromBinary(_id), mailboxId })));
    const addresses = new Map<string, string | null>();
    for (const mailboxId of new Set(found.map((one) => one.mailboxId))) addresses.set(mailboxId, await this.mailboxes.addressOf(mailboxId));
    return found.map(({ ticketId, mailboxId }) => ({ ticketId, place: addresses.get(mailboxId) ?? null, url: null, trace: null }));
  }

  copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]> {
    return this.copiesOf(texts.map(({ ticketId }) => ticketId));
  }

  /** What it takes to find it again is not written down yet, so each copy is for a person and nobody asks for this. */
  remove(): Promise<never> {
    return Promise.reject(new Error('Nothing removes the copies of Gmail yet'));
  }
}
