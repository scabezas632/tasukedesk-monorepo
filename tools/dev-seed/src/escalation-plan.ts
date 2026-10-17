import type { TicketPlan } from './builders.js';
import { ESCALATION_WORDS } from './content.js';
import type { EscalationWords } from './content.js';

/**
 * Pure plan of the escalations of one product (ADR-0055, ADR-0056): which ticket, which specialist team, and what each side does. No I/O.
 *
 * The rules it keeps: only tickets the batch leaves OPEN or ON_HOLD are escalated (never SOLVED or CLOSED, golden rule 6, nor discarded or NEW), and the
 * escalations that stay open and those that close go on different tickets. A ticket with an open escalation sits in internal review (ON_HOLD); one whose
 * escalations all closed is back in an OPEN status, so the batch keeps both status categories.
 */

/** What is done to an escalation after the help desk opens it, in order, each by whoever does it in reality. */
export type EscalationStep = 'take' | 'specialist-note' | 'desk-note' | 'request' | 'provide' | 'resolve' | 'return' | 'redirect';
export type EscalationEnd = 'PENDING' | 'IN_PROGRESS' | 'AWAITING_INFORMATION' | 'RESOLVED' | 'RETURNED';

export interface EscalationPlan {
  readonly index: number;
  /** Index into the ticket plans of the product. */
  readonly ticketIndex: number;
  /** Index into the specialist teams of the product. */
  readonly team: number;
  /** The specialist team it is redirected to, or null. */
  readonly redirectTo: number | null;
  readonly steps: readonly EscalationStep[];
  /** The state it is left in. */
  readonly ends: EscalationEnd;
}

interface Shape {
  readonly steps: readonly EscalationStep[];
  readonly ends: EscalationEnd;
  /** The team when the product has two specialist teams. */
  readonly team: number;
  readonly redirect?: true;
}

/** What stays open: on the ticket kept in internal review first, then on the second one (the first one when there is only one). */
const KEPT: readonly (readonly Shape[])[] = [
  [
    { steps: [], ends: 'PENDING', team: 0 },
    { steps: ['take', 'request'], ends: 'AWAITING_INFORMATION', team: 1 },
    { steps: ['redirect'], ends: 'PENDING', team: 0, redirect: true },
  ],
  [
    { steps: ['take', 'specialist-note', 'desk-note'], ends: 'IN_PROGRESS', team: 0 },
    { steps: ['take', 'request', 'provide', 'specialist-note'], ends: 'IN_PROGRESS', team: 1 },
  ],
];

/** What closes, on a ticket of its own: returned first (the window closes, the ticket is back in progress), then a new one resolved. */
const CLOSED: readonly Shape[] = [
  { steps: ['return'], ends: 'RETURNED', team: 1 },
  { steps: ['take', 'desk-note', 'resolve'], ends: 'RESOLVED', team: 0 },
];

/** One round of escalations every this many tickets of the product, and always one when there are tickets to carry it. */
const TICKETS_PER_ROUND = 20;

const targetOf = (plan: TicketPlan): string | undefined => (plan.outcome.kind === 'state' ? plan.outcome.target : undefined);

/** The help desk agent (0 or 1) who holds the ticket: the one whose turn it is, or the other one after a supervisor reassigned it. */
export function deskOf(plan: TicketPlan): 0 | 1 {
  const turn = plan.index % 2;
  return (plan.assignment === 'reassigned' ? (turn + 1) % 2 : turn) as 0 | 1;
}

/** The escalations of a product whose tickets are `tickets` and that has `specialistTeams` specialist teams (1 or 2). */
export function planEscalations(tickets: readonly TicketPlan[], specialistTeams: number): EscalationPlan[] {
  if (specialistTeams < 1) return [];
  const open = tickets.filter((plan) => targetOf(plan) === 'OPEN').map((plan) => plan.index);
  const onHold = tickets.filter((plan) => targetOf(plan) === 'ON_HOLD').map((plan) => plan.index);
  const rounds = Math.max(1, Math.floor(tickets.length / TICKETS_PER_ROUND));
  const plans: EscalationPlan[] = [];
  const add = (ticketIndex: number, shape: Shape): void => {
    if (shape.redirect === true && specialistTeams < 2) return;
    const team = specialistTeams < 2 ? 0 : shape.team;
    plans.push({ index: plans.length, ticketIndex, team, redirectTo: shape.redirect === true ? 1 : null, steps: shape.steps, ends: shape.ends });
  };

  for (let round = 0; round < rounds; round++) {
    const closed = open.shift();
    const first = onHold.shift() ?? open.shift();
    if (closed === undefined || first === undefined) break;
    const second = onHold.shift() ?? open.shift() ?? first;
    for (const [position, shapes] of KEPT.entries()) for (const shape of shapes) add(position === 0 ? first : second, shape);
    for (const shape of CLOSED) add(closed, shape);
  }
  return plans;
}

/** The words of one escalation, in rotation. */
export const escalationWords = (index: number): EscalationWords => ESCALATION_WORDS[index % ESCALATION_WORDS.length] as EscalationWords;
