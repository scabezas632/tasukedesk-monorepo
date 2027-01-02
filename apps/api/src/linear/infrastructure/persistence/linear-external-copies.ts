import type { ExternalCopySource, FoundCopy, TextsWanted } from '../../../privacy/application/ports/external-copies.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { LinearTicketIssueDoc } from './linear-ticket-issue.schema.js';

/**
 * The issues of Linear about some tickets (ADR-0191 §7), whatever their status: one that is detached is still there, and Linear may have one that Tasuke Desk never knew was created.
 * Served by the unique `tenantId + ticketId` index; nothing of the issue is read but its number and its link.
 */
export class LinearExternalCopies implements ExternalCopySource {
  readonly destination = 'LINEAR';

  constructor(private readonly issues: TenantScopedCollection<LinearTicketIssueDoc>) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]> {
    const issues = await this.issues.driver.find({ ticketId: { $in: ticketIds.map(toBinary) } }, { projection: { ticketId: 1, identifier: 1, url: 1 } });
    return issues.map(({ ticketId, identifier, url }) => ({ ticketId: fromBinary(ticketId), place: identifier ?? null, url: url ?? null, trace: null }));
  }

  copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]> {
    return this.copiesOf(texts.map(({ ticketId }) => ticketId));
  }

  /** What it takes to find it again is not written down yet, so each copy is for a person and nobody asks for this. */
  remove(): Promise<never> {
    return Promise.reject(new Error('Nothing removes the copies of Linear yet'));
  }
}
