import type { Escalation as WireEscalation, EscalationSummary } from '@tasuke/contracts';
import type { EscalationSummaryRow, EscalationView } from '../../application/escalation-queries.js';
import type { EscalationTicketDigest } from '../../application/ports/escalation-ticket-digests.js';

const iso = (date: Date): string => date.toISOString();
const isoOrNull = (date: Date | null): string | null => (date === null ? null : iso(date));

const ticketsToWire = (tickets: readonly EscalationTicketDigest[]) => tickets.map((ticket) => ({ ...ticket }));

/** A row of a list as the wire carries it: dates as ISO text, no text of the escalation, and what it shows of each ticket. */
export const summaryToWire = (row: EscalationSummaryRow): EscalationSummary => ({
  ...row,
  ticketIds: [...row.ticketIds],
  openedAt: iso(row.openedAt),
  legStartedAt: iso(row.legStartedAt),
  tickets: ticketsToWire(row.tickets),
});

/** A whole escalation as the wire carries it. The response schema (`@ApiOk`) is an allowlist, so the two shapes cannot drift apart unnoticed. */
export function escalationToWire(view: EscalationView): WireEscalation {
  const current = view.legs[view.legs.length - 1];
  return {
    id: view.id,
    productId: view.productId,
    ticketIds: [...view.ticketIds],
    ownerTeamId: view.ownerTeamId,
    state: view.state,
    teamId: view.teamId,
    level: view.level,
    takerId: view.takerId,
    redirectCount: view.redirectCount,
    openedAt: iso(view.openedAt),
    legStartedAt: iso(current?.startedAt ?? view.openedAt),
    reason: view.reason,
    summary: view.summary,
    openedBy: view.openedBy,
    legs: view.legs.map((leg) => ({ ...leg, startedAt: iso(leg.startedAt), takenAt: isoOrNull(leg.takenAt) })),
    informationRequests: view.informationRequests.map((request) => ({ ...request, askedAt: iso(request.askedAt), answeredAt: isoOrNull(request.answeredAt) })),
    notes: view.notes.map((note) => ({ ...note, createdAt: iso(note.createdAt) })),
    closure: view.closure === null ? null : { ...view.closure, at: iso(view.closure.at) },
    tickets: ticketsToWire(view.tickets),
  };
}
