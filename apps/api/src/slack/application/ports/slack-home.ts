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
  /** The ticket's product: its panel link opens in it (ADR-0074 §2). */
  readonly productId: string;
  readonly sla: HomeSlaBadge | null;
  /**
   * ADR-0074 §3, ADR-0066 §1: owned by a help desk team the agent is a member of now, so «Link to an escalation» is offered (section 2). A hint, like the
   * panel's: `LinkTicketToEscalation` decides when the modal is submitted.
   */
  readonly linkable: boolean;
}

/** A row of an escalation: facts only (ADR-0074 §6), never its reason, summary, questions, answers or notes. */
export interface HomeEscalationRow {
  readonly escalationId: string;
  /** The escalation's product (its tickets'): its panel link opens in it (ADR-0074 §2). */
  readonly productId: string;
  /** The first of its tickets the agent may read, `null` when there is none. */
  readonly ticket: HomeTicketFacts | null;
  readonly state: string;
  /** The team the escalation is at now, `null` when its name is unknown. */
  readonly teamName: string | null;
  readonly level: number;
  readonly sla: HomeSlaBadge | null;
  /** How many tickets the escalation has linked (ADR-0066), the first included. */
  readonly linkedTickets: number;
  /** The agent holds it: took it, or it is assigned to them while still PENDING (ADR-0130; section 5's «Yours»). */
  readonly yours: boolean;
  /**
   * ADR-0074 §3, ADR-0130 §6: PENDING at a team the agent is a member of now, assigned or not, so «Take escalation» is offered (section 5). A hint, like the panel's: `TakeEscalation`
   * decides when it is pressed.
   */
  readonly takeable: boolean;
}

/**
 * A section as it was read: its rows (at most five shown; `more` when there were others), a read that failed (it says so, the rest still shows) or one the
 * agent cannot read (not shown). A section with no rows is not shown either.
 */
export type HomeSection<R> = { readonly kind: 'ROWS'; readonly rows: readonly R[]; readonly more: boolean } | { readonly kind: 'FAILED' } | { readonly kind: 'HIDDEN' };

/**
 * ADR-0074 §1, §2: the one exact total of the Home: how many tickets of the agent's help desk teams are pending communication with nobody assigned, read with
 * the inbox's counts by status (ADR-0064 §5) and the same filters; `capped` when a count reached its cap (there may be more).
 */
export interface HomePendingUnassigned {
  readonly count: number;
  readonly capped: boolean;
  /** The help desk teams it was counted for: the panel's queue nobody has taken, of that team when there is one. */
  readonly teamIds: readonly string[];
  /** The one product of those teams, which the link opens in; `null` when they are in several. */
  readonly productId: string | null;
}

/** The agent's Home, already read as the agent (ADR-0074 §1), in the order of its sections: 1, 2, 3, 4 and 5. */
export interface HomeContent {
  /** When it was read: the «Updated at» line. */
  readonly at: Date;
  /** Section 1: my open tickets at risk or breached, nearest due first. */
  readonly slaAtRisk: HomeSection<HomeTicketRow>;
  /** Section 2: my other open tickets (none shown in section 1). */
  readonly myTickets: HomeSection<HomeTicketRow>;
  /** Section 3 (help desk agents): my tickets pending communication. */
  readonly pendingCommunication: HomeSection<HomeTicketRow>;
  /** Below section 3: the unassigned ones of my help desk; `null` when there is no count to show (no help desk team, or it could not be read). */
  readonly pendingUnassigned: HomePendingUnassigned | null;
  /** Section 4: my escalations, assigned to me. */
  readonly myEscalations: HomeSection<HomeEscalationRow>;
  /** Section 5: my teams' escalations. */
  readonly teamEscalations: HomeSection<HomeEscalationRow>;
  /** The teams section 5 was read from: the panel's queue of the team when there is one. */
  readonly teamIds: readonly string[];
  /** The one product of those teams, which the queue's link opens in (ADR-0074 §2); `null` when there are none or they are in several. */
  readonly teamProductId: string | null;
  /** ADR-0121 §7: after section 5, the open tickets of each product where the agent is a viewer («Lector»), who has no personal queue there. */
  readonly productTickets: readonly HomeProductTickets[];
}

/** ADR-0121 §7: the open tickets of one product a viewer reads, in the inbox order, with the product's name from its first row (`null` without rows). */
export interface HomeProductTickets {
  readonly productId: string;
  readonly productName: string | null;
  readonly section: HomeSection<HomeTicketRow>;
}

/** Writes the Home views (Block Kit), in the installation's language, with links to the panel when its address is known. */
export interface SlackHomeViews {
  /** `notice`: what came of the agent's last action from the Home (ADR-0074 §3), already in the installation's language, said first. */
  home(content: HomeContent, notice?: string): SlackHomeView;
  /** ADR-0074 §4: the fixed view of a Slack user who maps to no active agent: no data, no buttons, only the way to sign in to the panel. */
  unmapped(): SlackHomeView;
}

/** ADR-0074 §5: how long after their last opening a Slack user's Home is still republished when something of theirs changes. */
export const SLACK_HOME_VIEW_RETENTION_MS = 14 * 86_400_000;

/**
 * ADR-0074 §5, §6: who opened the Home lately, per organization: the Slack user, the agent they mapped to and when, ids and instants only. Kept
 * `SLACK_HOME_VIEW_RETENTION_MS` after the last opening; only they get a republication, so a Slack user who never looks costs nothing.
 */
export interface SlackHomeViewers {
  /** The Slack user opened the Home as that agent at `at` (a later opening moves it on, an earlier one changes nothing). */
  opened(slackUserId: string, agentId: string, at: Date): Promise<void>;
  /** The Slack user maps to no agent now: nothing is republished for them until they open the Home again. */
  forget(slackUserId: string): Promise<void>;
  /** The Slack users who opened the Home as one of these agents at `since` or later. */
  slackUsersOf(agentIds: readonly string[], since: Date): Promise<string[]>;
}

/**
 * ADR-0074 §5: the pace of `views.publish` of one installation, below Slack's tier 4. A queued republication waits for a slot of its own; an opening or a
 * Refresh goes at once and takes the next slot, so the queued ones yield to it; a 429 holds the queued ones until Slack's Retry-After.
 */
export interface HomePublishPace {
  /** A queued publication: `undefined` to publish now (the slot is taken), else the instant of the slot kept for `holder`. */
  reserve(installation: string, now: Date, holder: string): Date | undefined;
  /** An opening or a Refresh publishes now: the next slot is taken for it. */
  takeNow(installation: string, now: Date): void;
  /** Slack answered a 429: no queued publication is let through before `until`. */
  pauseUntil(installation: string, until: Date): void;
}

/**
 * ADR-0074 §5: whom a fact changed the Home of, read as things stand now (never from what the fact carried beyond its ids): the assignee of a ticket and the
 * members of a team.
 */
export interface HomeAudience {
  /** `null` for a ticket with nobody assigned, or one that is not found. */
  assigneeOf(ticketId: string): Promise<string | null>;
  /** None for a team that is not found. */
  membersOf(teamId: string): Promise<readonly string[]>;
}
