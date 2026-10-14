/**
 * One envelope Slack delivers over Socket Mode (ADR-0054 §1): an Events API event (a message in a thread), an interaction (a button, a modal submission).
 * The same shape would come from the HTTP transport of §7: the translator behind the sink never knows which transport brought it.
 */
export interface SlackEnvelope {
  /** Slack's id of the delivery; what an interaction is deduplicated by. */
  readonly envelopeId: string;
  /** `events_api`, `interactive`, ... (Slack's closed vocabulary). */
  readonly type: string;
  /** The id of the event inside an `events_api` envelope: what an event is deduplicated by (a retry carries a new envelope id). */
  readonly eventId: string | undefined;
  /** As Slack sent it: untrusted, parsed by whoever handles it. Never logged (it carries what people wrote). */
  readonly payload: unknown;
}

/** What the acknowledgement carries back to Slack: for a modal's submission, what the modal does next (`response_action`: show errors, or the next view). */
export type SlackAck = Readonly<Record<string, unknown>>;

/**
 * Where the connection hands each envelope before acknowledging it (within Slack's 3 seconds). SP-19: the envelope is recorded in the inbox and translated
 * later, out of the acknowledgement, into a use-case command with an identified actor (golden rule 3). What it answers goes back with the acknowledgement
 * (`undefined`: a plain one). Never throws for a payload it does not understand: that is acknowledged and dropped.
 */
export interface SlackEnvelopeSink {
  accept(envelope: SlackEnvelope): Promise<SlackAck | undefined>;
}
