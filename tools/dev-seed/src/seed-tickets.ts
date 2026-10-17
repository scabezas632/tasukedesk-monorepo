import type { TasukeClient } from '@tasuke/sdk';
import { buildContacts, planTickets, ticketContent } from './builders.js';
import type { CompanySpec, StateTarget, TicketPlan } from './builders.js';
import { INTERNAL_NOTES } from './content.js';
import type { Random } from './random.js';
import type { AgentRef, ProductWorld, StatusIds } from './seed-config.js';
import type { Sessions } from './session.js';
import type { Tally } from './tally.js';

/** How many different customers write to a product in one batch: enough that some write more than once. */
const CONTACTS_PER_PRODUCT = 8;

/** The statuses a ticket goes through, from NEW, to end in `target`, along the edges of the default workflow (and the product's own status). */
export function statusPath(target: StateTarget, statuses: StatusIds): string[] {
  switch (target) {
    case 'NEW':
      return [];
    case 'OPEN':
      return [statuses.inProgress];
    case 'WAITING_CUSTOMER':
      return [statuses.inProgress, statuses.waitingCustomer];
    case 'ON_HOLD':
      return [statuses.inProgress, statuses.internalReview];
    case 'CUSTOM':
      return [statuses.inProgress, statuses.custom];
    case 'SOLVED':
      return [statuses.inProgress, statuses.solved];
    case 'CLOSED':
      return [statuses.inProgress, statuses.solved, statuses.closed];
  }
}

export interface TicketContext {
  readonly sessions: Sessions;
  readonly tally: Tally;
  readonly random: Random;
  readonly tag: string;
  readonly companies: readonly CompanySpec[];
  readonly companyIds: readonly string[];
  readonly log: (line: string) => void;
}

/** The agents of a product, signed in as they are now (after the teams were made). */
export interface Workers {
  readonly desk: readonly [{ agent: AgentRef; client: TasukeClient }, { agent: AgentRef; client: TasukeClient }];
  readonly supervisor: { agent: AgentRef; client: TasukeClient };
  readonly productAdmin: { agent: AgentRef; client: TasukeClient };
}

/** The tickets of a product the seed opened, by the index of their plan, and the agents who worked them. */
export interface SeededTickets {
  readonly workers: Workers;
  readonly tickets: readonly { readonly plan: TicketPlan; readonly id: string }[];
}

async function signInWorkers(sessions: Sessions, world: ProductWorld): Promise<Workers> {
  const [one, two, supervisor, productAdmin] = world.agents as [AgentRef, AgentRef, AgentRef, AgentRef];
  return {
    desk: [
      { agent: one, client: await sessions.signIn(one) },
      { agent: two, client: await sessions.signIn(two) },
    ],
    supervisor: { agent: supervisor, client: await sessions.signIn(supervisor) },
    productAdmin: { agent: productAdmin, client: await sessions.signIn(productAdmin) },
  };
}

/**
 * `count` tickets of one product, the way the product works them: the customers' requests come in through the product's API key (so the
 * contacts are created by it), and the help desk agents of the product do the rest. Everything the API refuses is counted and skipped.
 */
export async function seedTickets(context: TicketContext, world: ProductWorld, count: number, withSplit: boolean): Promise<SeededTickets | undefined> {
  if (count === 0) return undefined;
  const { tally, random, tag } = context;
  const workers = await signInWorkers(context.sessions, world);
  const service = context.sessions.asService(world.serviceKey);
  const contacts = buildContacts(random, tag, context.companies, CONTACTS_PER_PRODUCT);
  const offset = Math.floor(random() * world.blueprint.templates.length);
  const tickets: { plan: TicketPlan; id: string }[] = [];

  for (const plan of planTickets(count, withSplit)) {
    const content = ticketContent(plan, world.blueprint, offset);
    const contact = contacts[plan.index % contacts.length] as (typeof contacts)[number];
    const topicId = content.topic === null ? undefined : world.topicIds[content.topic];
    const opened = await service.ticketsOpen({
      subject: content.subject,
      body: content.body,
      requester: { email: contact.email, displayName: contact.displayName },
      externalId: `seed-${tag}-${world.identity.prefix}-${String(plan.index)}`,
      ...(topicId === undefined ? {} : { topicId }),
    });
    tally.add('tickets');
    tickets.push({ plan, id: opened.id });
    const turn = workers.desk[plan.index % 2] as Workers['desk'][number];
    const other = workers.desk[(plan.index + 1) % 2] as Workers['desk'][number];
    await work(context, world, workers, plan, opened.id, { turn, other, companyId: contact.companyIndex === null ? undefined : context.companyIds[contact.companyIndex] });
  }
  context.log(`tickets ${world.identity.prefix}: ${String(count)}`);
  return { workers, tickets };
}

async function work(
  context: TicketContext,
  world: ProductWorld,
  workers: Workers,
  plan: TicketPlan,
  ticketId: string,
  who: { turn: Workers['desk'][number]; other: Workers['desk'][number]; companyId: string | undefined },
): Promise<void> {
  const { tally } = context;
  const { turn, other } = who;

  if (plan.outcome.kind === 'discard') {
    const { reason, restore } = plan.outcome;
    if (!(await tally.succeeded(`discard ${reason}`, () => turn.client.ticketsDiscard(ticketId, { reason })))) return;
    tally.add('discarded');
    if (restore && (await tally.succeeded('restore', () => turn.client.ticketsRestore(ticketId)))) tally.add('restored');
    return;
  }

  if (plan.priority !== 'NORMAL' && (await tally.succeeded('priority', () => turn.client.ticketsChangePriority(ticketId, { priority: plan.priority })))) tally.add('priorityChanges');
  if (plan.repriorityTo !== null) {
    const priority = plan.repriorityTo;
    if (await tally.succeeded('priority', () => turn.client.ticketsChangePriority(ticketId, { priority }))) tally.add('priorityChanges');
  }

  if (plan.splitFirstMessage) await splitFirstMessage(context, turn.client, ticketId);

  if (plan.assignment !== 'none' && (await tally.succeeded('assign', () => turn.client.ticketsAssign(ticketId, { agentId: turn.agent.id })))) {
    tally.add('assignments');
    if (plan.assignment === 'reassigned' && (await tally.succeeded('reassign', () => workers.supervisor.client.ticketsAssign(ticketId, { agentId: other.agent.id })))) tally.add('reassignments');
  }

  for (let note = 0; note < plan.notes; note++) {
    const body = INTERNAL_NOTES[(plan.index + note) % INTERNAL_NOTES.length] as string;
    if (await tally.succeeded('internal note', () => turn.client.ticketsAddNote(ticketId, { body }))) tally.add('internalNotes');
  }

  // The company is the product admin's to decide. Done before the ticket is closed, which freezes it.
  if (plan.linkCompany !== 'none' && who.companyId !== undefined) {
    const companyId = who.companyId;
    const includeOtherOpenTickets = plan.linkCompany === 'ticket-and-others';
    if (await tally.succeeded('company link', () => workers.productAdmin.client.ticketsLinkCompany(ticketId, { companyId, includeOtherOpenTickets }))) tally.add('companyLinks');
  }

  if (plan.outcome.kind === 'state') {
    for (const statusId of statusPath(plan.outcome.target, world.statuses)) {
      if (!(await tally.succeeded('transition', () => turn.client.ticketsTransition(ticketId, { statusId })))) break;
      tally.add('transitions');
    }
  }
}

/** The customer's first message becomes a ticket of its own (the agent saw two requests in one mail). */
async function splitFirstMessage(context: TicketContext, client: TasukeClient, ticketId: string): Promise<void> {
  const view = await client.ticketsGet(ticketId);
  const message = view.viewer === 'AGENT' ? view.messages.find((m) => m.author.type === 'CONTACT' && m.visibility === 'PUBLIC') : undefined;
  if (message === undefined) return;
  if (await context.tally.succeeded('split', () => client.ticketsSplit(ticketId, message.id))) {
    context.tally.add('splits');
    context.tally.add('tickets');
  }
}
