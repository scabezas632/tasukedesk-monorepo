import type { ExternalCopy, ExternalCopySource } from '../../../privacy/application/ports/external-copies.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { LinearTicketIssueDoc } from './linear-ticket-issue.schema.js';

/**
 * The issues of Linear about some tickets (ADR-0191 §7), whatever their status: one that is detached is still there, and Linear may have one that Tasuke Desk never knew was created.
 * Served by the unique `tenantId + ticketId` index; ids only.
 */
export class LinearExternalCopies implements ExternalCopySource {
  readonly destination = 'LINEAR';

  constructor(private readonly issues: TenantScopedCollection<LinearTicketIssueDoc>) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly ExternalCopy[]> {
    const issues = await this.issues.driver.find({ ticketId: { $in: ticketIds.map(toBinary) } }, { projection: { ticketId: 1 } });
    return issues.map(({ ticketId }) => ({ ticketId: fromBinary(ticketId) }));
  }
}
