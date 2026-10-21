import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { SlackBlock } from '../../application/ports/slack-threads.js';

/** Who an answer goes to: a person in a channel, inside the thread they acted in. Ephemeral: only they see it. */
export interface EphemeralTarget {
  readonly channelId: string;
  readonly userId: string;
  readonly threadTs: string | undefined;
}

/** A modal `views.open` opened: its id and hash, to replace it later with `views.update`; or that it did not open (logged by Slack's code). */
export type OpenedView = { readonly opened: true; readonly viewId: string; readonly hash: string | undefined } | { readonly opened: false };

/** What replaces an opened modal: its id, the hash it was opened with (Slack refuses it if the modal changed meanwhile) and the new view. */
export interface ViewUpdate {
  readonly viewId: string;
  readonly hash?: string | undefined;
  readonly view: SlackBlock;
}

/**
 * What came of replacing an opened modal: `UPDATED`; `CLOSED` when the modal is gone or changed meanwhile (`not_found`, `hash_conflict`: the person closed
 * it, nothing to tell); `FAILED` for any other refusal or fault (not connected, rate limited, an invalid view), so the person is told it failed.
 */
export type ViewUpdateOutcome = 'UPDATED' | 'CLOSED' | 'FAILED';

/**
 * SP-19: how Tasuke answers in Slack the person who acted (`chat.postEphemeral`, `views.open`, `views.update`, with the bot token). An answer that cannot be
 * delivered is logged with Slack's code and dropped: it never undoes what the use case did.
 */
export interface SlackResponder {
  ephemeral(to: EphemeralTarget, message: { readonly text: string; readonly blocks?: readonly SlackBlock[] }): Promise<void>;
  /** Opens a modal for the press that carries `triggerId` (Slack accepts it for 3 seconds), answering its id and hash, or that it did not open (logged). */
  openView(triggerId: string, view: SlackBlock): Promise<OpenedView>;
  /** Replaces an opened modal (no trigger id needed); a refusal or fault is logged by its code (`ViewUpdateOutcome`). */
  updateView(update: ViewUpdate): Promise<ViewUpdateOutcome>;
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
