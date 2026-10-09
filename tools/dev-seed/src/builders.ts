import {
  AUTOMATED_TEMPLATES,
  COMPANY_NAMES,
  FIRST_NAMES,
  LAST_NAMES,
  NOT_SUPPORT_TEMPLATES,
  SPAM_TEMPLATES,
} from './content.js';
import type { ProductBlueprint, TicketTemplate } from './content.js';
import { capitals, shuffled } from './random.js';
import type { Random } from './random.js';

/** Pure builders of the dummy data: no I/O, every random choice comes from the injected `Random`. */

export const slugOf = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// --- products ---------------------------------------------------------------------------------------------------------------

export interface ProductIdentity {
  readonly name: string;
  readonly prefix: string;
}

export interface TakenProducts {
  readonly names: ReadonlySet<string>;
  readonly prefixes: ReadonlySet<string>;
}

/**
 * The name and prefix of a product: the blueprint's own when they are free, otherwise a name with the run tag and a prefix of the
 * blueprint's first letters plus random capitals (a prefix is 2 to 5 capital letters). `taken` holds names in lower case.
 */
export function chooseProductIdentity(blueprint: ProductBlueprint, taken: TakenProducts, random: Random, tag: string): ProductIdentity {
  const nameFree = !taken.names.has(blueprint.name.toLowerCase());
  const name = nameFree ? blueprint.name : `${blueprint.name} ${tag}`;
  if (!taken.prefixes.has(blueprint.prefix)) return { name, prefix: blueprint.prefix };
  for (let attempt = 0; attempt < 200; attempt++) {
    const prefix = `${blueprint.prefix.slice(0, 3)}${capitals(random, 2)}`;
    if (!taken.prefixes.has(prefix)) return { name, prefix };
  }
  throw new Error('No free product prefix found');
}

// --- people -----------------------------------------------------------------------------------------------------------------

/** `count` different full names. */
export function fullNames(random: Random, count: number): string[] {
  const combinations = FIRST_NAMES.flatMap((first) => LAST_NAMES.map((last) => `${first} ${last}`));
  if (count > combinations.length) throw new Error('Not enough names');
  return shuffled(combinations, random).slice(0, count);
}

export type ProductRole = 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN';

export interface AgentSpec {
  readonly role: ProductRole | 'PLATFORM_ADMIN';
  readonly displayName: string;
  /** What the person types in the development provider to sign in. Not personal data. */
  readonly subject: string;
  readonly email: string;
}

const agentSpec = (role: AgentSpec['role'], displayName: string, subject: string): AgentSpec => ({ role, displayName, subject, email: `${subject}@example.test` });

/** The agents of one product: a pair of AGENT, a SUPERVISOR and a PRODUCT_ADMIN, whose subjects carry the prefix and the run tag. */
export function productAgents(prefix: string, tag: string, names: readonly [string, string, string, string]): AgentSpec[] {
  const p = prefix.toLowerCase();
  return [
    agentSpec('AGENT', names[0], `agente-${p}-1-${tag}`),
    agentSpec('AGENT', names[1], `agente-${p}-2-${tag}`),
    agentSpec('SUPERVISOR', names[2], `supervisor-${p}-${tag}`),
    agentSpec('PRODUCT_ADMIN', names[3], `admin-${p}-${tag}`),
  ];
}

export const platformAdminAgent = (tag: string, name: string): AgentSpec => agentSpec('PLATFORM_ADMIN', name, `plataforma-${tag}`);

// --- companies and contacts -------------------------------------------------------------------------------------------------

export interface CompanySpec {
  readonly name: string;
  readonly domains: readonly string[];
}

/** 5 to 8 companies (as asked), with one or two domains each. `.test` is reserved for tests, so no address here can belong to anybody. */
export function buildCompanies(random: Random, tag: string, takenNames: ReadonlySet<string>): CompanySpec[] {
  const count = 5 + Math.floor(random() * 4);
  return shuffled(COMPANY_NAMES, random)
    .slice(0, count)
    .map((base, index) => {
      const name = takenNames.has(base.toLowerCase()) ? `${base} ${tag}` : base;
      const slug = slugOf(base);
      const domains = [`${slug}-${tag}.test`];
      if (index % 2 === 0) domains.push(`grupo-${slug}-${tag}.test`);
      return { name, domains };
    });
}

export interface ContactSpec {
  readonly displayName: string;
  readonly email: string;
  /** Index into the companies of the batch, or null for a free-mail contact. */
  readonly companyIndex: number | null;
}

/** The customers of one product: about two thirds from a company's domain, the rest on a free-mail domain. */
export function buildContacts(random: Random, tag: string, companies: readonly CompanySpec[], count: number): ContactSpec[] {
  const names = fullNames(random, count);
  return names.map((displayName, index) => {
    const local = slugOf(displayName).replace(/-/g, '.');
    const company = index % 3 === 2 || companies.length === 0 ? undefined : companies[index % companies.length];
    if (company === undefined) return { displayName, email: `${local.replace(/\./g, '')}.${tag}${String(index)}@gmail.com`, companyIndex: null };
    return { displayName, email: `${local}.${tag}${String(index)}@${company.domains[0] as string}`, companyIndex: companies.indexOf(company) };
  });
}

// --- tickets ----------------------------------------------------------------------------------------------------------------

export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type DiscardReason = 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT';
export type StateTarget = 'NEW' | 'OPEN' | 'WAITING_CUSTOMER' | 'ON_HOLD' | 'CUSTOM' | 'SOLVED' | 'CLOSED';

export type Outcome =
  | { readonly kind: 'state'; readonly target: StateTarget }
  | { readonly kind: 'discard'; readonly reason: DiscardReason; readonly restore: boolean };

export interface TicketPlan {
  readonly index: number;
  readonly outcome: Outcome;
  readonly priority: Priority;
  /** A second priority change after the first one, for the history. */
  readonly repriorityTo: Priority | null;
  readonly notes: number;
  readonly assignment: 'none' | 'self' | 'reassigned';
  readonly splitFirstMessage: boolean;
  readonly linkCompany: 'none' | 'ticket' | 'ticket-and-others';
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`No item at ${String(index)}`);
  return item;
}

const state = (target: StateTarget): Outcome => ({ kind: 'state', target });
const discard = (reason: DiscardReason, restore = false): Outcome => ({ kind: 'discard', reason, restore });

/** The first tickets of a batch: one of every state, then each discard reason and a discard that is restored. */
const GUARANTEED: readonly Outcome[] = [
  state('NEW'),
  state('OPEN'),
  state('WAITING_CUSTOMER'),
  state('ON_HOLD'),
  state('SOLVED'),
  state('CLOSED'),
  discard('SPAM'),
  discard('AUTOMATED'),
  discard('NOT_SUPPORT'),
  discard('NOT_SUPPORT', true),
];

/** What the rest looks like: mostly work in progress, as in a real queue. */
const FILL: readonly Outcome[] = [
  state('OPEN'), state('NEW'), state('OPEN'), state('WAITING_CUSTOMER'), state('SOLVED'), state('CUSTOM'),
  state('OPEN'), state('NEW'), state('CLOSED'), state('WAITING_CUSTOMER'), state('ON_HOLD'), state('SOLVED'),
];

const PRIORITIES: readonly Priority[] = ['NORMAL', 'HIGH', 'NORMAL', 'LOW', 'URGENT', 'NORMAL', 'HIGH'];

/**
 * The plan of `count` tickets of one product. Deterministic: the index decides everything, so a batch always has every status
 * category, every priority and every discard reason as soon as it is big enough (10 tickets cover the guaranteed ones).
 * `withSplit` marks one ticket whose first message is split into a ticket of its own.
 */
export function planTickets(count: number, withSplit: boolean): TicketPlan[] {
  return Array.from({ length: count }, (_, index): TicketPlan => {
    const outcome = index < GUARANTEED.length ? at(GUARANTEED, index) : at(FILL, (index - GUARANTEED.length) % FILL.length);
    const discarded = outcome.kind === 'discard';
    const priority = discarded ? 'NORMAL' : at(PRIORITIES, index % PRIORITIES.length);
    const worked = !discarded && outcome.target !== 'NEW';
    return {
      index,
      outcome,
      priority,
      repriorityTo: !discarded && index % 7 === 5 ? 'URGENT' : null,
      notes: discarded ? 0 : index % 3 === 0 ? 0 : 1 + (index % 2),
      assignment: discarded ? 'none' : worked ? (index % 4 === 1 ? 'reassigned' : 'self') : index % 3 === 0 ? 'self' : 'none',
      splitFirstMessage: withSplit && index === 2,
      linkCompany: discarded ? 'none' : index % 5 === 1 ? 'ticket-and-others' : index % 5 === 3 ? 'ticket' : 'none',
    };
  });
}

export interface TicketContent {
  readonly subject: string;
  readonly body: string;
  /** Index into the topics of the product, or null (a discard has no topic). */
  readonly topic: number | null;
}

const rotate = <T>(items: readonly T[], position: number): T => items[position % items.length] as T;

/** The words of a ticket: a request of the product for a regular one, a mail of the kind that is discarded for a discard. */
export function ticketContent(plan: TicketPlan, blueprint: ProductBlueprint, offset: number): TicketContent {
  if (plan.outcome.kind === 'discard') {
    const pool: readonly Pick<TicketTemplate, 'subject' | 'body'>[] = plan.outcome.reason === 'SPAM' ? SPAM_TEMPLATES : plan.outcome.reason === 'AUTOMATED' ? AUTOMATED_TEMPLATES : NOT_SUPPORT_TEMPLATES;
    return { ...rotate(pool, plan.index + offset), topic: null };
  }
  const template = rotate(blueprint.templates, plan.index + offset);
  return { subject: template.subject, body: template.body, topic: template.topic };
}

/** The tickets of a batch for `products` products: what each one gets, the remainder going to the first ones. */
export function shareTickets(total: number, products: number): number[] {
  return Array.from({ length: products }, (_, index) => Math.floor(total / products) + (index < total % products ? 1 : 0));
}
