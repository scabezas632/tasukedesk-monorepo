import type { AgentTicketView, InternalRequestTarget, OpenTicketDependency, StatusCategory, TicketDependency } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { cellText } from './directory';
import { topicRows } from './topic-tree';

/**
 * ADR-0110 §2: a request to another product is opened from any ticket the agent reads, except a `CLOSED` or discarded one, or one they read only (ADR-0121 §3, a VIEWER). The API
 * decides the rest (who reads the ticket, which products take requests).
 */
export const canOpenInternalRequest = (ticket: Pick<AgentTicketView, 'statusCategory' | 'discard' | 'readOnlyAccess' | 'erasedAt' | 'frozenAt'>): boolean =>
  ticket.readOnlyAccess !== true && ticket.erasedAt === undefined && ticket.frozenAt === undefined && ticket.statusCategory !== 'CLOSED' && ticket.discard === null;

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
export function targetTopicChoices(target: { readonly id: string; readonly topics: readonly InternalRequestTarget['topics'][number][] }, separator: string): { value: string; label: string }[] {
  return topicRows(target.topics.map((topic) => ({ ...topic, archived: false, productId: target.id }))).map((row) => ({ value: row.topic.id, label: row.path.join(separator) }));
}

/**
 * ADR-0110 §3: whether a change of status asks to confirm the open dependencies: entering a `SOLVED` category, or `CLOSED` from an open one. What is already solved closes without
 * asking again (product decision, 2026-11-13). The API decides in the end: this only lets the panel ask before the request, and a refusal is asked about all the same.
 */
export const asksDependencyConfirmation = (from: StatusCategory, to: StatusCategory): boolean => from !== 'SOLVED' && from !== 'CLOSED' && (to === 'SOLVED' || to === 'CLOSED');

/** One open dependency as the warning before resolving lists it: its number, and its product when the panel knows its name. */
export interface OpenDependencyLine {
  readonly ticketId: string;
  readonly number: string;
  readonly productName?: string;
}

/** The lines of the warning from the open dependencies the API listed in its refusal, named by the dependencies the panel already read when it knows them. */
export function openDependencyLines(refused: readonly OpenTicketDependency[], known: readonly OpenDependencyLine[]): OpenDependencyLine[] {
  return refused.map((dependency) => {
    const name = known.find((line) => line.ticketId === dependency.ticketId)?.productName;
    return name === undefined ? { ticketId: dependency.ticketId, number: dependency.number } : { ticketId: dependency.ticketId, number: dependency.number, productName: name };
  });
}

/** Who opened a request, by name: the directory's, else the interlocutor's when it is them (an agent of another product the directory may not hold). */
export const openerName = (dependency: Pick<TicketDependency, 'openedBy' | 'interlocutor'>, lookup: Pick<Lookup, 'agentName'>): string =>
  cellText(dependency.openedBy, lookup.agentName(dependency.openedBy) ?? (dependency.interlocutor.agentId === dependency.openedBy ? dependency.interlocutor.displayName : undefined));
