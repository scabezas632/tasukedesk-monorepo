import type { AutomationQuickReplyDirectory } from '../../automations/application/ports/automation-quick-reply.directory.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CannedResponseScope } from '../domain/canned-response.js';
import type { CannedResponseRepository } from '../domain/canned-response.repository.js';

/** Implements the automations port (ADR-0085 §3): a rule's note takes an ACTIVE quick reply of the PRODUCT scope of the rule's product, never a team's or a personal one. */
export class CannedResponsesAutomationQuickReplyDirectory implements AutomationQuickReplyDirectory {
  constructor(private readonly replies: CannedResponseRepository) {}

  async isProductReplyOf(productId: string, quickReplyId: string): Promise<boolean> {
    return (await this.productReplyTextOf(productId, quickReplyId)).isSome();
  }

  async productReplyTextOf(productId: string, quickReplyId: string): Promise<Option<string>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const found = await this.replies.findById(quickReplyId); // any letter case; a value that is not an id finds nothing
    if (found.isNone()) return None;
    const reply = found.unwrap();
    return reply.productId === product && reply.scope === CannedResponseScope.PRODUCT && !reply.isArchived ? Some(reply.toSnapshot().text) : None;
  }
}
