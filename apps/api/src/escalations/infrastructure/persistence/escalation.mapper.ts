import type { UnscopedDoc } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { Escalation, isEscalationState } from '../../domain/escalation.js';
import type { EscalationSnapshot } from '../../domain/escalation.js';
import type { EscalationDoc } from './escalation.schema.js';

const optionalId = (binary: EscalationDoc['openedBy'] | null | undefined): string | null => (binary === null || binary === undefined ? null : fromBinary(binary));

/** A stored escalation as the aggregate. A state or a closure that is not one of the model's is storage we did not write: a fault, never an outcome. */
export function toAggregate(doc: EscalationDoc): Escalation {
  if (!isEscalationState(doc.state)) throw new Error(`The escalation ${fromBinary(doc._id)} is in a state that is not one of the model's: ${doc.state}`);
  const closure = doc.closure ?? null;
  if (closure !== null && closure.kind !== 'RESOLVED' && closure.kind !== 'RETURNED') throw new Error(`The escalation ${fromBinary(doc._id)} has a closure that is not one of the model's`);
  const snapshot: EscalationSnapshot = {
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    tickets: doc.windows.map((link) => ({ ticketId: fromBinary(link.ticketId), windowKey: fromBinary(link.windowKey) })),
    state: doc.state,
    reason: doc.pii.reason,
    summary: doc.pii.summary,
    openedBy: fromBinary(doc.openedBy),
    openedAt: doc.openedAt,
    legs: doc.legs.map((leg) => ({ teamId: fromBinary(leg.teamId), level: leg.level, startedAt: leg.startedAt, reason: leg.pii.reason ?? null, takenBy: optionalId(leg.takenBy), takenAt: leg.takenAt ?? null })),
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
  };
  return Escalation.fromSnapshot(snapshot);
}

const optionalBinary = (id: string | null) => (id === null ? null : toBinary(id));

/** The aggregate as stored: every text under a `pii` subdocument, the team of the current leg kept next to the legs for the queue. */
export function toDocument(s: EscalationSnapshot): Omit<UnscopedDoc<EscalationDoc>, 'version'> {
  const current = s.legs[s.legs.length - 1];
  if (current === undefined) throw new Error(`The escalation ${s.id} has no leg`);
  return {
    _id: toBinary(s.id),
    productId: toBinary(s.productId),
    ownerTeamId: toBinary(s.ownerTeamId),
    ticketIds: s.tickets.map((link) => toBinary(link.ticketId)),
    windows: s.tickets.map((link) => ({ ticketId: toBinary(link.ticketId), windowKey: toBinary(link.windowKey) })),
    state: s.state,
    teamId: toBinary(current.teamId),
    openedBy: toBinary(s.openedBy),
    openedAt: s.openedAt,
    legs: s.legs.map((leg) => ({ teamId: toBinary(leg.teamId), level: leg.level, startedAt: leg.startedAt, takenBy: optionalBinary(leg.takenBy), takenAt: leg.takenAt, pii: { reason: leg.reason } })),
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
  };
}
