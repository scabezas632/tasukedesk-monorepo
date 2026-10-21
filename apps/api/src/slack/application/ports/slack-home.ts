import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SlackBlock } from './slack-threads.js';

/** A Home tab view (Block Kit, at most 100 blocks): private to the one Slack user it is published for (ADR-0074 §6). */
export interface SlackHomeView {
  readonly type: 'home';
  readonly blocks: readonly SlackBlock[];
}

export interface SlackHomePublication {
  readonly tenantId: TenantId;
  readonly slackUserId: string;
  readonly view: SlackHomeView;
  /** The hash of the view the publication was read against (from the event or the press): a publication made meanwhile wins. */
  readonly hash?: string | undefined;
}

/** Why a publication failed, without anything Slack said in words: no installation, a token refused, a Slack code (safe to log), or a fault. */
export type SlackHomePublishFailure = 'NOT_CONNECTED' | 'AUTH' | 'PLATFORM' | 'UNAVAILABLE';

export type SlackHomePublishOutcome =
  | { readonly kind: 'PUBLISHED' }
  /** Another publication replaced the view this one was read against: the newer one stays. */
  | { readonly kind: 'HASH_CONFLICT' }
  | { readonly kind: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  | { readonly kind: 'FAILED'; readonly failure: SlackHomePublishFailure; readonly code?: string };

/**
 * ADR-0074 §5: publishes the Home tab of one Slack user (`views.publish`, no scope of its own). It never retries by itself: a 429 is answered with its
 * Retry-After for the caller to decide.
 */
export interface SlackHomePublisher {
  publish(publication: SlackHomePublication): Promise<SlackHomePublishOutcome>;
}

/** How a ticket's customer SLA or an escalation's level SLA stands for its badge (ADR-0058 §4, §6): the most urgent running clock, or a paused one. */
export type HomeSlaTone = 'BREACHED' | 'AT_RISK' | 'ON_TIME' | 'PAUSED';

export interface HomeSlaBadge {
  readonly tone: HomeSlaTone;
  /** When the clock reaches (or reached) its target; `null` for a paused clock. */
  readonly dueAt: Date | null;
}

/**
 * What a row says of a ticket (ADR-0074 §1, §6): what the internal threads already say (`TicketDigests`), never the customer's e-mail or phone, with the exact
 * e-mail of the contact already replaced in the subject (ADR-0070 §6).
 */
export interface HomeTicketFacts {
  readonly ticketId: string;
  readonly number: string;
  readonly productName: string | null;
  readonly subject: string | null;
  readonly contactName: string | null;
  readonly companyName: string | null;
}

export interface HomeTicketRow {
  readonly ticket: HomeTicketFacts;
  readonly sla: HomeSlaBadge | null;
}

/** A row of an escalation: facts only (ADR-0074 §6), never its reason, summary, questions, answers or notes. */
export interface HomeEscalationRow {
  readonly escalationId: string;
  /** The first of its tickets the agent may read, `null` when there is none. */
  readonly ticket: HomeTicketFacts | null;
  readonly state: string;
  /** The team the escalation is at now, `null` when its name is unknown. */
  readonly teamName: string | null;
  readonly level: number;
  readonly sla: HomeSlaBadge | null;
  /** How many tickets the escalation has linked (ADR-0066), the first included. */
  readonly linkedTickets: number;
  /** The agent took it (section 5's «Yours»). */
  readonly yours: boolean;
}

/**
 * A section as it was read: its rows (at most five shown; `more` when there were others), a read that failed (it says so, the rest still shows) or one the
 * agent cannot read (not shown). A section with no rows is not shown either.
 */
export type HomeSection<R> = { readonly kind: 'ROWS'; readonly rows: readonly R[]; readonly more: boolean } | { readonly kind: 'FAILED' } | { readonly kind: 'HIDDEN' };

/**
 * The agent's Home, already read as the agent (ADR-0074 §1): section 2 (my tickets), 4 (my escalations, assigned to me) and 5 (my teams' escalations). Sections
 * 1 and 3 come with rollout slice 2 as new fields.
 */
export interface HomeContent {
  /** When it was read: the «Updated at» line. */
  readonly at: Date;
  readonly myTickets: HomeSection<HomeTicketRow>;
  readonly myEscalations: HomeSection<HomeEscalationRow>;
  readonly teamEscalations: HomeSection<HomeEscalationRow>;
  /** The teams section 5 was read from: the panel's queue of the team when there is one. */
  readonly teamIds: readonly string[];
}

/** Writes the Home views (Block Kit), in the installation's language, with links to the panel when its address is known. */
export interface SlackHomeViews {
  home(content: HomeContent): SlackHomeView;
  /** ADR-0074 §4: the fixed view of a Slack user who maps to no active agent: no data, no buttons, only the way to sign in to the panel. */
  unmapped(): SlackHomeView;
}
