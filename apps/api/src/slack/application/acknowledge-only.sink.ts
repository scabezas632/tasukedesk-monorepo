import type { SlackAck, SlackEnvelope, SlackEnvelopeSink } from './ports/slack-envelope.js';

/**
 * SP-18: the connection exists, but nothing comes in through it yet. Every envelope is acknowledged and dropped. SP-19 replaces this sink with the one that
 * records the envelope in the inbox (`event_id` for events, `envelope_id` for interactions) and translates it into a use-case command with an identified
 * actor (ADR-0054 §1 and §5, golden rule 3).
 */
export class AcknowledgeOnlySink implements SlackEnvelopeSink {
  accept(envelope: SlackEnvelope): Promise<SlackAck | undefined> {
    void envelope;
    return Promise.resolve(undefined);
  }
}
