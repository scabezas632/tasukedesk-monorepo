import type { UnscopedDoc } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { Escalation, isEscalationState, levelSlaAtRiskAtOf, levelSlaBreachAtOf, levelSlaDueKeyOf, RELATED_LINK_SKIP_REASONS } from '../../domain/escalation.js';
import type { EscalationLeg, EscalationSnapshot, EscalationTicketLink, RelatedLinkSkip, RelatedLinkSkipReason } from '../../domain/escalation.js';
import type { EscalationDoc, LegSlaDoc, LevelClockDoc } from './escalation.schema.js';
import { SLA_CLOCK_STATES } from '../../../shared/kernel/sla-clock.js';
import type { SlaClockSnapshot, SlaClockState } from '../../../shared/kernel/sla-clock.js';
import { FIRST_ROUNDS } from '../../domain/level-sla.js';
import type { LegSlaSnapshot, LevelSlaPriority, LevelSlaRounds } from '../../domain/level-sla.js';

const PRIORITIES: readonly string[] = ['URGENT', 'HIGH', 'NORMAL', 'LOW'];

function clockOf(id: string, clock: LevelClockDoc): SlaClockSnapshot {
  if (!SLA_CLOCK_STATES.includes(clock.state as SlaClockState)) throw new Error(`The escalation ${id} has a level clock in a state that is not one of the model's: ${clock.state}`);
  return { targetMinutes: clock.targetMinutes, elapsedMinutes: clock.elapsedMinutes, state: clock.state as SlaClockState, since: clock.since, dueAt: clock.dueAt ?? null, breachedAt: clock.breachedAt ?? null, metAt: clock.metAt ?? null };
}

/**
 * The level clocks of a stored leg. A leg stored before the level clocks (ADR-0058 §6) has no `sla` field: that is no clock. R3 review: clocks that are not the
 * model's (storage we did not write) are read as no clocks too, and reported through `unreadable`, so one bad row never fails a page or a command. B5: the
 * aggregate marks such a leg (`slaUnreadable`) and the repository writes the stored value back as it was, so a save never overwrites it.
 */
export function legSlaOf(id: string, sla: LegSlaDoc | null | undefined, unreadable: () => void = () => undefined): LegSlaSnapshot | null {
  if (sla === null || sla === undefined) return null;
  try {
    return strictLegSlaOf(id, sla);
  } catch {
    unreadable();
    return null;
  }
}

function strictLegSlaOf(id: string, sla: LegSlaDoc): LegSlaSnapshot {
  if (typeof sla !== 'object' || (sla.take !== null && (sla.take === undefined || typeof sla.take !== 'object')) || sla.resolve === null || typeof sla.resolve !== 'object') throw new Error(`The escalation ${id} has level clocks that are not the model's`);
  if (!PRIORITIES.includes(sla.priority)) throw new Error(`The escalation ${id} has level clocks of a priority that is not one of the model's`);
  return { policyId: sla.policyId === null || sla.policyId === undefined ? null : fromBinary(sla.policyId), priority: sla.priority as LevelSlaPriority, take: sla.take === null ? null : clockOf(id, sla.take), takeSuspended: sla.takeSuspended === true, resolve: clockOf(id, sla.resolve), rounds: roundsOf(id, sla.rounds) };
}

const isRound = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function roundsOf(id: string, rounds: LegSlaDoc['rounds']): LevelSlaRounds {
  if (rounds === null || rounds === undefined) return FIRST_ROUNDS; // stored before the due stretches: the first one
  const valid = [rounds.TAKE, rounds.RESOLVE].every((clock) => clock !== null && typeof clock === 'object' && isRound(clock.AT_RISK) && isRound(clock.BREACHED));
  if (!valid) throw new Error(`The escalation ${id} has level clocks with due stretches that are not the model's`);
  return { TAKE: { AT_RISK: rounds.TAKE.AT_RISK, BREACHED: rounds.TAKE.BREACHED }, RESOLVE: { AT_RISK: rounds.RESOLVE.AT_RISK, BREACHED: rounds.RESOLVE.BREACHED } };
}

const legSlaDocOf = (sla: LegSlaSnapshot | null): LegSlaDoc | null =>
  sla === null ? null : { policyId: sla.policyId === null ? null : toBinary(sla.policyId), priority: sla.priority, take: sla.take === null ? null : { ...sla.take }, ...(sla.takeSuspended ? { takeSuspended: true } : {}), resolve: { ...sla.resolve }, rounds: { TAKE: { ...sla.rounds.TAKE }, RESOLVE: { ...sla.rounds.RESOLVE } } };

const optionalId = (binary: EscalationDoc['openedBy'] | null | undefined): string | null => (binary === null || binary === undefined ? null : fromBinary(binary));

/** A stored escalation as the aggregate. A state or a closure that is not one of the model's is storage we did not write: a fault, never an outcome. */
export function toAggregate(doc: EscalationDoc, unreadable: () => void = () => undefined): Escalation {
  if (!isEscalationState(doc.state)) throw new Error(`The escalation ${fromBinary(doc._id)} is in a state that is not one of the model's: ${doc.state}`);
  const closure = doc.closure ?? null;
  if (closure !== null && closure.kind !== 'RESOLVED' && closure.kind !== 'RETURNED') throw new Error(`The escalation ${fromBinary(doc._id)} has a closure that is not one of the model's`);
  const snapshot: EscalationSnapshot = {
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    tickets: doc.windows.map(linkOf),
    state: doc.state,
    reason: doc.pii.reason,
    summary: doc.pii.summary,
    openedBy: fromBinary(doc.openedBy),
    openedAt: doc.openedAt,
    legs: doc.legs.map((leg) => legOf(fromBinary(doc._id), leg, unreadable)),
    informationRequests: (doc.informationRequests ?? []).map((request) => ({
      id: fromBinary(request.id),
      question: request.pii.question,
      askedBy: fromBinary(request.askedBy),
      askedAt: request.askedAt,
      answer: request.pii.answer ?? null,
      answeredBy: optionalId(request.answeredBy),
      answeredAt: request.answeredAt ?? null,
    })),
    notes: (doc.notes ?? []).map((note) => ({ id: fromBinary(note.id), authorId: fromBinary(note.authorId), body: note.pii.body, createdAt: note.createdAt })),
    closure: closure === null ? null : { kind: closure.kind as 'RESOLVED' | 'RETURNED', text: closure.pii.text, by: fromBinary(closure.by), at: closure.at },
    levelSlaSuspended: doc.levelSlaSuspended === true,
    levelSlaAtRiskAt: doc.levelSlaAtRiskAt ?? null,
    relatedLinkSkips: (doc.relatedLinkSkips ?? []).flatMap((skip): RelatedLinkSkip[] => (isSkipReason(skip.reason) ? [{ ticketId: fromBinary(skip.ticketId), reason: skip.reason }] : [])),
  };
  return Escalation.fromSnapshot(snapshot);
}

/** A reason this code never writes is left out of the list rather than shown as something it is not. */
const isSkipReason = (reason: string): reason is RelatedLinkSkipReason => (RELATED_LINK_SKIP_REASONS as readonly string[]).includes(reason);

/** R3 review: both customer fields absent on a link is a customer never recorded (none); present, even as `null`, is a known customer, ids or not. */
function linkOf(link: EscalationDoc['windows'][number]): EscalationTicketLink {
  const read = { ticketId: fromBinary(link.ticketId), windowKey: fromBinary(link.windowKey) };
  const recorded = Object.hasOwn(link, 'contactId') || Object.hasOwn(link, 'companyId');
  return recorded ? { ...read, customer: { contactId: optionalId(link.contactId), companyId: optionalId(link.companyId) } } : read;
}

function legOf(id: string, leg: EscalationDoc['legs'][number], unreadable: () => void): EscalationLeg {
  let unreadableSla = false;
  const sla = legSlaOf(id, leg.sla, () => {
    unreadableSla = true;
    unreadable();
  });
  const read: EscalationLeg = { teamId: fromBinary(leg.teamId), level: leg.level, startedAt: leg.startedAt, reason: leg.pii.reason ?? null, takenBy: optionalId(leg.takenBy), takenAt: leg.takenAt ?? null, sla };
  return unreadableSla ? { ...read, slaUnreadable: true } : read;
}

const optionalBinary = (id: string | null) => (id === null ? null : toBinary(id));

/** The aggregate as stored: every text under a `pii` subdocument, the team of the current leg and its due key kept next to the legs for the queues. */
export function toDocument(s: EscalationSnapshot): Omit<UnscopedDoc<EscalationDoc>, 'version'> {
  const current = s.legs[s.legs.length - 1];
  if (current === undefined) throw new Error(`The escalation ${s.id} has no leg`);
  return {
    _id: toBinary(s.id),
    productId: toBinary(s.productId),
    ownerTeamId: toBinary(s.ownerTeamId),
    ticketIds: s.tickets.map((link) => toBinary(link.ticketId)),
    // Only once recorded (R3 review): a link without a customer stores neither field, so it reads back as none.
    windows: s.tickets.map((link) => ({
      ticketId: toBinary(link.ticketId),
      windowKey: toBinary(link.windowKey),
      ...(link.customer === undefined ? {} : { contactId: optionalBinary(link.customer.contactId), companyId: optionalBinary(link.customer.companyId) }),
    })),
    state: s.state,
    teamId: toBinary(current.teamId),
    openedBy: toBinary(s.openedBy),
    openedAt: s.openedAt,
    legs: s.legs.map((leg) => ({
      teamId: toBinary(leg.teamId),
      level: leg.level,
      startedAt: leg.startedAt,
      takenBy: optionalBinary(leg.takenBy),
      takenAt: leg.takenAt,
      sla: legSlaDocOf(leg.sla),
      pii: { reason: leg.reason },
    })),
    informationRequests: s.informationRequests.map((request) => ({
      id: toBinary(request.id),
      askedBy: toBinary(request.askedBy),
      askedAt: request.askedAt,
      answeredBy: optionalBinary(request.answeredBy),
      answeredAt: request.answeredAt,
      pii: { question: request.question, answer: request.answer },
    })),
    notes: s.notes.map((note) => ({ id: toBinary(note.id), authorId: toBinary(note.authorId), createdAt: note.createdAt, pii: { body: note.body } })),
    // Null, never absent, while open: an update that left the field out would keep what the document had.
    closure: s.closure === null ? null : { kind: s.closure.kind, by: toBinary(s.closure.by), at: s.closure.at, pii: { text: s.closure.text } },
    pii: { reason: s.reason, summary: s.summary },
    levelSlaSuspended: s.levelSlaSuspended,
    levelSlaDueKey: levelSlaDueKeyOf(s),
    // ADR-0161 §8: null where they do not apply, never absent, so a save never leaves the instant of a clock that no longer runs.
    levelSlaBreachAt: levelSlaBreachAtOf(s),
    levelSlaAtRiskAt: levelSlaAtRiskAtOf(s),
    // Always written, an empty list too: an update that left the field out would keep what the document had.
    relatedLinkSkips: s.relatedLinkSkips.map((skip) => ({ ticketId: toBinary(skip.ticketId), reason: skip.reason })),
  };
}
