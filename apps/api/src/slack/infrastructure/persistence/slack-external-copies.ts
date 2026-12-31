import type { ExternalCopy, ExternalCopySource } from '../../../privacy/application/ports/external-copies.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackThreadDoc } from './mongo-slack-threads.js';

/** The threads of Slack about some tickets (ADR-0191 §7). Served by the unique `tenantId + ticketId + channelId` index; ids only. */
export class SlackExternalCopies implements ExternalCopySource {
  readonly destination = 'SLACK';

  constructor(private readonly threads: TenantScopedCollection<SlackThreadDoc>) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly ExternalCopy[]> {
    const opened = await this.threads.driver.find({ ticketId: { $in: ticketIds.map(toBinary) }, ts: { $type: 'string' } }, { projection: { ticketId: 1 } });
    return opened.map(({ ticketId }) => ({ ticketId: fromBinary(ticketId) }));
  }
}
