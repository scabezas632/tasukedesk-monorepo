import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SlackUnavailableError } from '../domain/slack.errors.js';
import type { AgentNoticeProfiles } from './ports/agent-notice-profiles.js';
import type { SlackDirectMessageUsers } from './slack-direct-message-users.js';

/** Why an agent can or cannot receive the direct messages of their notices (ADR-0140 §5). */
export type SlackDirectMessagesStatus = 'AVAILABLE' | 'ORGANIZATION_OFF' | 'NO_SLACK_USER';

export interface SlackDirectMessagesAvailabilityView {
  readonly status: SlackDirectMessagesStatus;
}

/**
 * ADR-0140 §3, §5: whether the signed-in agent can receive the direct messages of their notices, for the Slack column of their profile. `ORGANIZATION_OFF` while the
 * installation has no Slack app connected or the organization did not turn on «Mensajes directos»; `NO_SLACK_USER` when no user of the installation's workspace has the
 * agent's e-mail (or the agent has none); `AVAILABLE` otherwise. It says nothing of the agent's own preferences. Slack that cannot be reached decides nothing: 503. The
 * agent asks about themself only; the notice stays in the bell in every case.
 */
export class GetMySlackDirectMessages {
  constructor(
    private readonly connected: () => boolean,
    private readonly organizationSwitch: { isOn(): Promise<boolean> },
    private readonly profiles: AgentNoticeProfiles,
    private readonly users: SlackDirectMessageUsers,
  ) {}

  async execute(query: { readonly actor: AgentActorRef }): Promise<Result<SlackDirectMessagesAvailabilityView, SlackUnavailableError>> {
    const { actor } = query;
    if (!this.connected() || !(await this.organizationSwitch.isOn())) return Ok({ status: 'ORGANIZATION_OFF' });
    const profile = await this.profiles.profileOf(actor.agentId);
    if (profile.isNone()) return Ok({ status: 'NO_SLACK_USER' });
    const lookup = await this.users.userOf(actor.tenantId, profile.unwrap().email);
    if (lookup.status === 'UNAVAILABLE') return Err(new SlackUnavailableError());
    return Ok({ status: lookup.status === 'FOUND' ? 'AVAILABLE' : 'NO_SLACK_USER' });
  }
}
