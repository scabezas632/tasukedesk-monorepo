import type { Option } from '../../../shared/kernel/result.js';

/**
 * ADR-0140 §3: what the Slack context knows of an agent to send them a notice as a direct message: the e-mail their Slack user is found by (ADR-0054 §5), the language
 * of their panel (`null`: they never chose one) and their stored notification preferences: kind, then channel, then whether they turned it on or off (a value they
 * never changed is absent, and reads as that channel's default).
 */
export interface AgentNoticeProfile {
  readonly email: string;
  readonly locale: 'es' | 'en' | null;
  readonly notifications: Readonly<Partial<Record<string, Readonly<Partial<Record<string, boolean>>>>>>;
}

/** Application port, asked of the identity context: `None` for an unknown agent, a deactivated one (it receives no notice) or one without an e-mail. */
export interface AgentNoticeProfiles {
  profileOf(agentId: string): Promise<Option<AgentNoticeProfile>>;
}
