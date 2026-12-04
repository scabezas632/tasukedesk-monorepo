import type { Option } from '../../shared/kernel/result.js';
import type { AgentNotification } from './agent-notification.js';

/**
 * The store of the personal notices, in the tenant of the context (ADR-0030). A notice changes in one way only (it is read), so there is no version: every write is
 * idempotent and two writers cannot lose each other's change.
 */
export interface AgentNotificationRepository {
  /** Stores it unless its recipient already has the notice of the same event: a redelivered event changes nothing. Says whether it was stored (a new notice). */
  add(notice: AgentNotification): Promise<boolean>;
  /** The notice `id` of `recipientId`; `None` for another agent's, an unknown one and a value that is not an id. */
  findOf(recipientId: string, id: string): Promise<Option<AgentNotification>>;
  /** Marks it read at `at` when it is still unread; a read one keeps its instant. */
  markRead(recipientId: string, id: string, at: Date): Promise<void>;
  /** Marks every unread notice of `recipientId` read at `at`. */
  markAllRead(recipientId: string, at: Date): Promise<void>;
}
