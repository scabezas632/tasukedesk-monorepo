import type { Escalation as WireEscalation, EscalationSla, EscalationSlaClock, EscalationSummary } from '@tasuke/contracts';
import type { LevelSlaClockView, LevelSlaView } from '../../application/level-sla-views.js';
import type { EscalationSummaryRow, EscalationView } from '../../application/escalation-queries.js';
import type { EscalationTicketView } from '../../application/frozen-escalation.js';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';

const iso = (date: Date): string => date.toISOString();
const isoOrNull = (date: Date | null): string | null => (date === null ? null : iso(date));

const ticketsToWire = (tickets: readonly EscalationTicketView[]) => tickets.map(({ tagIds, ...ticket }) => ({ ...withFrozenMark(ticket), ...(tagIds === undefined ? {} : { tagIds: [...tagIds] }) }));

/** A row of a list as the wire carries it: dates as ISO text, no text of the escalation, and what it shows of each ticket. */
/** A level clock as the wire carries it: each instant only when it has one. */
const clockToWire = (clock: LevelSlaClockView): EscalationSlaClock => ({
  state: clock.state,
  standing: clock.standing,
  ...(clock.dueAt === null ? {} : { dueAt: iso(clock.dueAt) }),
  ...(clock.breachedAt === null ? {} : { breachedAt: iso(clock.breachedAt) }),
  ...(clock.metAt === null ? {} : { metAt: iso(clock.metAt) }),
});

/** ADR-0060 §8.6, §8.8: the policy the clocks kept travels with them, absent for clocks that kept none. */
const slaToWire = (sla: LevelSlaView | null): EscalationSla | null => {
  if (sla === null) return null;
  const { policyId, policyName, policyDeleted } = sla;
  const policy = policyId === undefined || policyName === undefined || policyDeleted === undefined ? {} : { policyId, policyName, policyDeleted };
  return { take: sla.take === null ? null : clockToWire(sla.take), resolve: clockToWire(sla.resolve), ...policy };
};

export const summaryToWire = (row: EscalationSummaryRow): EscalationSummary => ({
  id: row.id,
  productId: row.productId,
  ticketIds: [...row.ticketIds],
  ownerTeamId: row.ownerTeamId,
  state: row.state,
  teamId: row.teamId,
  level: row.level,
  takerId: row.takerId,
  redirectCount: row.redirectCount,
  openedAt: iso(row.openedAt),
  legStartedAt: iso(row.legStartedAt),
  tickets: ticketsToWire(row.tickets),
  sla: slaToWire(row.sla),
  closedAt: isoOrNull(row.closedAt), // the instant only, never the closing text (ADR-0062 §3)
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
    legs: view.legs.map((leg) => ({ teamId: leg.teamId, level: leg.level, startedAt: iso(leg.startedAt), reason: leg.reason, takenBy: leg.takenBy, takenAt: isoOrNull(leg.takenAt) })),
    informationRequests: view.informationRequests.map((request) => ({ ...request, askedAt: iso(request.askedAt), answeredAt: isoOrNull(request.answeredAt) })),
    notes: view.notes.map((note) => ({ ...note, createdAt: iso(note.createdAt) })),
    closure: view.closure === null ? null : { ...view.closure, at: iso(view.closure.at) },
    originTicketId: view.originTicketId,
    tickets: ticketsToWire(view.tickets),
    sla: slaToWire(view.sla),
    closedAt: view.closure === null ? null : iso(view.closure.at),
    relatedLinkSkips: view.relatedLinkSkips.map((skip) => ({ ticketId: skip.ticketId, reason: skip.reason })),
    ...withFrozenMark({ ...(view.frozenAt === undefined ? {} : { frozenAt: view.frozenAt }), ...(view.contentWithheld === undefined ? {} : { contentWithheld: view.contentWithheld }) }),
  };
}

/** ADR-0161 §8: `breached` and `slaAtRiskOnly` as the use cases take them; `'false'` is no filter, and what is not asked is not passed. */
export const slaFiltersOf = (query: { readonly breached?: 'true' | 'false' | undefined; readonly slaAtRiskOnly?: 'true' | 'false' | undefined }): { breached?: boolean; slaAtRiskOnly?: boolean } => ({
  ...(query.breached === undefined ? {} : { breached: query.breached === 'true' }),
  ...(query.slaAtRiskOnly === undefined ? {} : { slaAtRiskOnly: query.slaAtRiskOnly === 'true' }),
});

/** ADR-0161 §9: `sort` and `direction`, only when asked: without them the list answers as it always did. */
export const orderOf = (query: { readonly sort?: string | undefined; readonly direction?: string | undefined }): { sort?: string; direction?: string } => ({
  ...(query.sort === undefined ? {} : { sort: query.sort }),
  ...(query.direction === undefined ? {} : { direction: query.direction }),
});
