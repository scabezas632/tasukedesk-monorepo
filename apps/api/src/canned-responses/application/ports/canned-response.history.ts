import type { ActorSummary } from '../../../shared/kernel/actor-ref.js';

/** One change of a quick reply (ADR-0078 §10): what kind, by whom and when. Never the title, the text nor a file name. */
export interface CannedResponseHistoryEntry {
  readonly change: 'CREATED' | 'UPDATED' | 'ARCHIVED' | 'RESTORED' | 'DELETED';
  readonly actor: ActorSummary;
  readonly occurredAt: Date;
}

/** What canned-responses asks of the audit context (ADR-0078 §10, ADR-0021): the audit entries of one quick reply, newest first. The audit context implements it. */
export interface CannedResponseHistory {
  entriesOf(cannedResponseId: string): Promise<readonly CannedResponseHistoryEntry[]>;
}
