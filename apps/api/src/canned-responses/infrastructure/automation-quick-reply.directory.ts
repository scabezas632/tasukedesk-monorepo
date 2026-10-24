import type { AutomationQuickReplyDirectory } from '../../automations/application/ports/automation-quick-reply.directory.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CannedResponseScope } from '../domain/canned-response.js';
import type { CannedResponseRepository } from '../domain/canned-response.repository.js';

/** Implements the automations port (ADR-0085 §3): a rule's note takes an ACTIVE quick reply of the PRODUCT scope of the rule's product, never a team's or a personal one. */
export class CannedResponsesAutomationQuickReplyDirectory implements AutomationQuickReplyDirectory {
  constructor(private readonly replies: CannedResponseRepository) {}

  async isProductReplyOf(productId: string, quickReplyId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    if (product === undefined) return false;
    const found = await this.replies.findById(quickReplyId); // any letter case; a value that is not an id finds nothing
    return found.map((reply) => reply.productId === product && reply.scope === CannedResponseScope.PRODUCT && !reply.isArchived).unwrapOr(false);
  }
}
