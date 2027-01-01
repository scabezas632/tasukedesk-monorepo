import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import type { EscalationView } from './escalation-queries.js';
import type { LevelSlaView } from './level-sla-views.js';
import type { EscalationTicketDigest } from './ports/escalation-ticket-digests.js';

/** What a read of an escalation shows of one of its tickets. */
export type EscalationTicketView = EscalationTicketDigest & FrozenMark;

/** A ticket of an escalation as the actor may see it: one whose data are frozen says nothing of what it is about (ADR-0191 §5). */
export const shownDigest = (actor: ActorRef, digest: EscalationTicketDigest): EscalationTicketView =>
  isWithheldFrom(actor, digest) ? { ...digest, subject: null, excerpt: '', contentWithheld: true } : digest;

/** The clocks without the SLA policy they run on, which may be the one of the company of the customer. */
export const withoutPolicy = (sla: LevelSlaView | null): LevelSlaView | null => (sla === null ? null : { take: sla.take, resolve: sla.resolve });

/**
 * An escalation as the actor may read it. Its texts are of the ticket it was opened for, as they are when that ticket is erased: with its data frozen, only the privacy officer
 * reads them. Its teams, its times, who did each thing and how it ended are of whoever worked on it, and stay.
 */
export function shownEscalation(actor: ActorRef, view: EscalationView, origin: EscalationTicketDigest | undefined): EscalationView {
  if (origin === undefined) return view;
  const marked = { ...view, ...frozenMarkOf(actor, origin) };
  if (!isWithheldFrom(actor, origin)) return marked;
  return {
    ...marked,
    reason: '',
    summary: '',
    legs: view.legs.map((leg) => ({ ...leg, reason: null })),
    informationRequests: view.informationRequests.map((request) => ({ ...request, question: '', answer: request.answer === null ? null : '' })),
    notes: view.notes.map((note) => ({ ...note, body: '' })),
    closure: view.closure === null ? null : { ...view.closure, text: '' },
  };
}
