import type { AgentTicketView, InternalRequestTarget, TicketDependency } from '@tasuke/sdk';
import { topicRows } from './topic-tree';

/**
 * ADR-0110 §2: a request to another product is opened from any ticket the agent reads, except a `CLOSED` or discarded one. The API decides the rest (who reads the ticket, which
 * products take requests).
 */
export const canOpenInternalRequest = (ticket: Pick<AgentTicketView, 'statusCategory' | 'discard'>): boolean => ticket.statusCategory !== 'CLOSED' && ticket.discard === null;

/**
 * ADR-0110 §3: a dependency is open while its ticket is not solved, closed or discarded; the API stamps `resolvedAt` when it stops being open and clears it when the ticket reopens.
 * What the agent cannot read (no category) is told by `resolvedAt` alone.
 */
export const isOpenDependency = (dependency: Pick<TicketDependency, 'resolvedAt' | 'discarded' | 'statusCategory'>): boolean =>
  dependency.resolvedAt === null && !dependency.discarded && dependency.statusCategory !== 'SOLVED' && dependency.statusCategory !== 'CLOSED';

/**
 * The words of a dependency's state (ADR-0110 §5): «Esperando tu respuesta» when its ticket waits on the requester, a discarded one as such, else its category. `undefined` when the
 * agent may not read the dependent ticket (only its number and product, §4).
 */
export function dependencyStateKey(dependency: Pick<TicketDependency, 'discarded' | 'statusCategory'>): string | undefined {
  if (dependency.discarded) return 'internalRequests.state.DISCARDED';
  if (dependency.statusCategory === null) return undefined;
  if (dependency.statusCategory === 'WAITING_CUSTOMER') return 'internalRequests.state.WAITING_REQUESTER';
  return `tickets.category.${dependency.statusCategory}`;
}

/** The active topics of a target product in the order of their tree, each named by its whole path (ADR-0042), for the optional topic of a request. */
export function targetTopicChoices(target: InternalRequestTarget, separator: string): { value: string; label: string }[] {
  return topicRows(target.topics.map((topic) => ({ ...topic, archived: false, productId: target.id }))).map((row) => ({ value: row.topic.id, label: row.path.join(separator) }));
}
