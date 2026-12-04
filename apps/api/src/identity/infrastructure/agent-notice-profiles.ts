import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentNoticeProfile, AgentNoticeProfiles } from '../../slack/application/ports/agent-notice-profiles.js';
import type { AgentRepository } from '../domain/agent.repository.js';

/**
 * Implements the Slack port `AgentNoticeProfiles` (ADR-0140 §3): the e-mail, panel language and notification preferences of an ACTIVE agent with an e-mail. A
 * deactivated agent keeps their subscriptions and receives no notice, so it has no profile here. The e-mail leaves identity only to be compared with Slack's.
 */
export class IdentityAgentNoticeProfiles implements AgentNoticeProfiles {
  constructor(private readonly agents: AgentRepository) {}

  async profileOf(agentId: string): Promise<Option<AgentNoticeProfile>> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const found = await this.agents.findById(id);
    if (found.isNone()) return None;
    const { active, email, preferences } = found.unwrap().toSnapshot();
    if (!active || email === null) return None;
    return Some({ email, locale: preferences.locale, notifications: preferences.notifications });
  }
}
