import type { TasukeClient } from '@tasuke/sdk';
import { ESCALATION_WORDS } from './content.js';
import { deskOf, escalationWords, planEscalations } from './escalation-plan.js';
import type { EscalationPlan, EscalationStep } from './escalation-plan.js';
import type { Random } from './random.js';
import type { ProductWorld } from './seed-config.js';
import type { SeededTickets } from './seed-tickets.js';
import type { Tally } from './tally.js';

export interface EscalationContext {
  readonly tally: Tally;
  readonly random: Random;
  readonly log: (line: string) => void;
}

interface Sides {
  /** The help desk agent who holds the ticket: escalates, answers the questions and adds notes from the help desk side. */
  readonly desk: TasukeClient;
  /** The specialist: the product admin, a member of every specialist team and of no help desk. Takes, asks, resolves, returns and redirects. */
  readonly specialist: TasukeClient;
}

/**
 * The escalations of one product (ADR-0055, ADR-0056), once its tickets were worked: escalating moves a ticket to internal review, so it comes after the
 * transitions of the ticket step, and only on tickets that stay open (see `planEscalations`). Everything the API refuses is counted and skipped.
 */
export async function seedEscalations(context: EscalationContext, world: ProductWorld, seeded: SeededTickets): Promise<void> {
  const plans = planEscalations(
    seeded.tickets.map((ticket) => ticket.plan),
    world.specialistTeamIds.length,
  );
  const offset = Math.floor(context.random() * ESCALATION_WORDS.length);
  for (const plan of plans) {
    const ticket = seeded.tickets[plan.ticketIndex];
    if (ticket === undefined) continue;
    const sides = { desk: seeded.workers.desk[deskOf(ticket.plan)].client, specialist: seeded.workers.productAdmin.client };
    await escalate(context, world, sides, plan, ticket.id, plan.index + offset);
  }
  context.log(`escalations ${world.identity.prefix}: ${String(plans.length)}`);
}

async function escalate(context: EscalationContext, world: ProductWorld, sides: Sides, plan: EscalationPlan, ticketId: string, wordsIndex: number): Promise<void> {
  const { tally } = context;
  const words = escalationWords(wordsIndex);
  const teamId = world.specialistTeamIds[plan.team];
  if (teamId === undefined) return;
  const created = await tally.attempt('escalate', () => sides.desk.ticketEscalationsEscalate(ticketId, { teamId, reason: words.reason, summary: words.summary }));
  if (created === undefined) return;
  tally.add('escalations');
  const id = created.escalationId;
  const redirectTeamId = plan.redirectTo === null ? undefined : world.specialistTeamIds[plan.redirectTo];

  const run: Record<EscalationStep, readonly [string, () => Promise<unknown>]> = {
    take: ['escalationsTaken', () => sides.specialist.escalationsTake(id)],
    'specialist-note': ['escalationNotes', () => sides.specialist.escalationsNote(id, { body: words.specialistNote })],
    'desk-note': ['escalationNotes', () => sides.desk.escalationsNote(id, { body: words.deskNote })],
    request: ['informationRequests', () => sides.specialist.escalationsRequest(id, { question: words.question })],
    provide: ['informationProvided', () => sides.desk.escalationsProvide(id, { answer: words.answer })],
    resolve: ['escalationsResolved', () => sides.specialist.escalationsResolve(id, { resolution: words.resolution })],
    return: ['escalationsReturned', () => sides.specialist.escalationsReturn(id, { reason: words.returnReason })],
    redirect: [
      'escalationsRedirected',
      () => (redirectTeamId === undefined ? Promise.reject(new Error('A redirect without a second specialist team')) : sides.specialist.escalationsRedirect(id, { teamId: redirectTeamId, reason: words.redirectReason })),
    ],
  };
  for (const step of plan.steps) {
    const [key, call] = run[step];
    // A step the API refuses leaves the escalation where it is: the next ones would be refused too.
    if (!(await tally.succeeded(`escalation ${step}`, call))) return;
    tally.add(key);
  }
}
