import { EscalationTransitionNotAllowedError } from '../../../escalations/domain/escalation.errors.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { errorTextOf } from './slack-inbound-copy.js';
import type { SlackInboundCopy } from './slack-inbound-copy.js';

/** Whose command on an escalation it is (escalation.policy): the team the escalation is at, or another side (the help desk, either side). */
export type EscalationSide = 'TARGET_TEAM' | 'OTHER';

/** ADR-0055 §5: a RESOLVED or RETURNED escalation is closed. */
const CLOSED_ESCALATION_STATES = new Set(['RESOLVED', 'RETURNED']);

/** Why an escalation in `state` refuses a command, when the state tells it: a closed one, or (for the team it is at) one nobody took yet. */
export function escalationStateRefusalTextOf(copy: SlackInboundCopy, state: string, side: EscalationSide): string | undefined {
  if (CLOSED_ESCALATION_STATES.has(state)) return copy.escalationClosed;
  if (side === 'TARGET_TEAM' && state === 'PENDING') return copy.escalationNotTaken;
  return undefined;
}

/**
 * Why an escalation command was refused, from what the use case answered and never beyond it: a refused command of the team the escalation is at
 * (escalation.policy, `TARGET_TEAM`) means the agent is not a member of it; the state machine names the state it refused in (an escalation nobody took yet,
 * or a closed one). Anything else is told from its code. The same buttons show for everyone in the channel, so the reason is the only guide.
 */
export function escalationRefusalTextOf(copy: SlackInboundCopy, error: DomainError, side: EscalationSide): string {
  if (side === 'TARGET_TEAM' && error.code === 'ESCALATION_ACTION_NOT_ALLOWED') return copy.escalationNotTargetMember;
  return (error instanceof EscalationTransitionNotAllowedError ? escalationStateRefusalTextOf(copy, error.state, side) : undefined) ?? errorTextOf(copy, error.code);
}
