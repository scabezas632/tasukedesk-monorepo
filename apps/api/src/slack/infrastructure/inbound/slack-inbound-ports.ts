import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { SlackBlock } from '../../application/ports/slack-threads.js';

/** Who an answer goes to: a person in a channel, inside the thread they acted in. Ephemeral: only they see it. */
export interface EphemeralTarget {
  readonly channelId: string;
  readonly userId: string;
  readonly threadTs: string | undefined;
}

/**
 * SP-19: how Tasuke answers in Slack the person who acted (`chat.postEphemeral`, `views.open`, with the bot token). An answer that cannot be delivered is
 * logged with Slack's code and dropped: it never undoes what the use case did.
 */
export interface SlackResponder {
  ephemeral(to: EphemeralTarget, message: { readonly text: string; readonly blocks?: readonly SlackBlock[] }): Promise<void>;
  /** Opens a modal for the press that carries `triggerId` (Slack accepts it for 3 seconds). `false`: it did not open (logged). */
  openView(triggerId: string, view: SlackBlock): Promise<boolean>;
}

/**
 * ADR-0054 §5, golden rules 3 and 9: the Slack user who acts, as the agent's `ActorRef` the use cases take: mapped by e-mail to an ACTIVE agent of the
 * organization, with its roles and teams read from Tasuke Desk now (never from Slack). `undefined`: unmapped, and nothing is executed.
 */
export interface SlackActors {
  actorOf(slackUserId: string): Promise<AgentActorRef | undefined>;
}

/** ADR-0054 §1: the envelopes already taken, by their key (the event id of an event, the envelope id of an interaction). */
export interface SlackEnvelopeInbox {
  /** Records the key: `true` the first time, `false` for an envelope Slack delivered again. */
  firstDelivery(key: string, now: Date): Promise<boolean>;
  /** Frees the key of an envelope whose work failed: Slack delivering it again (an event's retry, a hand-over) does it then. */
  forget(key: string): Promise<void>;
}
