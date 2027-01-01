import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { cutToCodePoints } from '../../shared/kernel/text-cut.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { OPEN_ESCALATION_STATES } from '../domain/escalation.js';
import type { Escalation, EscalationSnapshot, EscalationState } from '../domain/escalation.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import { EscalatedTicketNotFoundError } from '../domain/escalation.errors.js';
import type { EscalationPolicy } from './escalation.policy.js';
import { readsThroughEscalations } from './escalation-queries.js';
import type { EscalatedTickets } from './ports/escalated-tickets.js';
import type { EscalationTeamDirectory } from './ports/escalation-team.directory.js';

/** ADR-0104 §5, ADR-0070 §2: the steps of an escalation that carry text. */
export type EscalationDialogueStepKind = 'OPENED' | 'INFORMATION_REQUESTED' | 'INFORMATION_PROVIDED' | 'REDIRECTED' | 'RESOLVED' | 'RETURNED' | 'ESCALATION_NOTE';

/** Who wrote a step: the help desk that owns the ticket or the team the escalation went to. Never a person. */
export type EscalationDialogueSide = 'HELP_DESK' | 'TEAM';

/** One step of the dialogue, as an integration may hand it over. PERSONAL DATA: the text, never in a log or a span. */
export interface EscalationDialogueStep {
  readonly kind: EscalationDialogueStepKind;
  /** `null` for a note whose author is in neither team now: the read cannot tell which side wrote it, and never guesses. */
  readonly side: EscalationDialogueSide | null;
  readonly at: Date;
  /** The protections of ADR-0104 §4: plain text (as stored), the customers' e-mails replaced, then the cut. */
  readonly text: string;
  readonly truncated: boolean;
}

export interface EscalationDialogue {
  readonly escalationId: string;
  readonly productId: string;
  readonly state: EscalationState;
  readonly teamId: string;
  readonly level: number;
  readonly openedAt: Date;
  readonly closedAt: Date | null;
  /** At most `limits.steps` of its steps with text, the most recent ones, oldest first. */
  readonly steps: readonly EscalationDialogueStep[];
  readonly earlierSteps: number;
}

export interface TicketEscalationDialogueView {
  readonly ticketId: string;
  readonly productId: string;
  /** At most `limits.escalations` of the escalations the agent reads: the open ones first, then the most recent. */
  readonly escalations: readonly EscalationDialogue[];
  readonly moreEscalations: number;
}

/** The caps of ADR-0104 §5, given by the caller (the MCP's are in `@tasuke/contracts`). */
export interface EscalationDialogueLimits {
  readonly escalations: number;
  readonly steps: number;
  readonly textLength: number;
}

/**
 * ADR-0104 §4 (3), ADR-0070 §6: the shared reader of ticketing and contacts, as the escalations context asks for it: the replacement of the exact e-mails of
 * the customers of these tickets, so the escalations context never holds an address.
 */
export interface EscalationDialogueTexts {
  redactionOf(ticketIds: readonly string[]): Promise<(text: string) => string>;
}

export interface GetTicketEscalationDialogueDeps {
  readonly escalations: Pick<EscalationRepository, 'findByTicket'>;
  readonly tickets: Pick<EscalatedTickets, 'findFor' | 'isFrozen'>;
  readonly policy: EscalationPolicy;
  /** The members of the help desk and of the teams, to tell the side of a note. */
  readonly teams: EscalationTeamDirectory;
  readonly texts: EscalationDialogueTexts;
  readonly limits: EscalationDialogueLimits;
}

export interface GetTicketEscalationDialogueQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /**
   * ADR-0104 §5, steps 2 and 3: whether the caller may hand the escalation dialogue over for a ticket of this product (its client's permission and the product's
   * switch). Asked only once the panel's rules let the actor read the ticket (step 1), so a ticket the actor may not read never reveals what its product turned on.
   */
  readonly allowedFor: (productId: string) => Promise<boolean>;
}

const isOpen = (escalation: Escalation): boolean => OPEN_ESCALATION_STATES.includes(escalation.state);

/** The open ones first, then the most recent (by when they opened), as ADR-0104 §5 orders them. */
const byOpenThenRecent = (a: Escalation, b: Escalation): number =>
  Number(isOpen(b)) - Number(isOpen(a)) || b.toSnapshot().openedAt.getTime() - a.toSnapshot().openedAt.getTime();

type RawStep = Omit<EscalationDialogueStep, 'text' | 'truncated'> & { readonly raw: string };

/**
 * ADR-0104 §5, the escalations side of `get_escalation_dialogue`: the dialogue of the escalations of a ticket, read as the agent who asks with the panel's own
 * rules, in the fixed order. Step 1, the policy: the agent reads the ticket (as `ListTicketEscalations`: whoever sees it, or a member of a team one of its
 * escalations passed through, ADR-0055 §6), and of its escalations only those `EscalationPolicy.canRead` lets them read (a specialist, those at their team).
 * Then the caller says whether the dialogue passes its two keys for the ticket's product; any failure answers the same "not found", so a caller never learns
 * which check failed. The filtering is here, never in an adapter. Steps name a side, never a person; files are never named. It writes and logs nothing.
 */
export class GetTicketEscalationDialogue {
  constructor(private readonly deps: GetTicketEscalationDialogueDeps) {}

  async execute(query: GetTicketEscalationDialogueQuery): Promise<Result<TicketEscalationDialogueView, EscalatedTicketNotFoundError>> {
    const ticketId = canonicalUuid(query.ticketId);
    if (ticketId === undefined || query.actor.type !== 'AGENT') return Err(new EscalatedTicketNotFoundError());
    const [seen, all] = await Promise.all([this.deps.tickets.findFor(query.actor, ticketId), this.deps.escalations.findByTicket(ticketId)]);
    if (seen.isNone() && !readsThroughEscalations(query.actor, all)) return Err(new EscalatedTicketNotFoundError());
    const productId = seen.isSome() ? seen.unwrap().productId : (all[0]?.productId ?? null);
    if (productId === null) return Err(new EscalatedTicketNotFoundError());
    // Only escalations of the ticket's product (an escalation links tickets of one product); anything else is left out, fail closed.
    const readable = all.filter((escalation) => escalation.productId === productId && this.deps.policy.canRead(query.actor, { productId: escalation.productId, ownerTeamId: escalation.ownerTeamId, teamId: escalation.teamId, takerId: escalation.holderId }));
    if (!(await query.allowedFor(productId))) return Err(new EscalatedTicketNotFoundError());

    const { limits } = this.deps;
    const told = await this.withoutFrozen(readable);
    const shown = [...told].sort(byOpenThenRecent).slice(0, limits.escalations);
    if (shown.length === 0) return Ok({ ticketId, productId, escalations: [], moreEscalations: 0 });
    const [redact, sideOf] = await Promise.all([this.deps.texts.redactionOf([...new Set(shown.flatMap((escalation) => escalation.ticketIds))]), this.noteSides(shown)]);
    const escalations = shown.map((escalation) => this.dialogueOf(escalation, redact, sideOf));
    return Ok({ ticketId, productId, escalations, moreEscalations: told.length - shown.length });
  }

  /** ADR-0191 §5: what an escalation says is of the customer of the ticket it was opened from; with their data frozen, it is as if there were none. */
  private async withoutFrozen(escalations: readonly Escalation[]): Promise<readonly Escalation[]> {
    const frozen = await Promise.all(escalations.map((escalation) => this.deps.tickets.isFrozen(escalation.originTicketId)));
    return escalations.filter((_, index) => frozen[index] !== true);
  }

  private dialogueOf(escalation: Escalation, redact: (text: string) => string, sideOf: (escalation: EscalationSnapshot, authorId: string) => EscalationDialogueSide | null): EscalationDialogue {
    const snapshot = escalation.toSnapshot();
    const all = stepsOf(snapshot, sideOf);
    const shown = all.slice(Math.max(0, all.length - this.deps.limits.steps));
    return {
      escalationId: snapshot.id,
      productId: snapshot.productId,
      state: snapshot.state,
      teamId: escalation.teamId,
      level: escalation.level,
      openedAt: snapshot.openedAt,
      closedAt: snapshot.closure?.at ?? null,
      steps: shown.map(({ raw, ...step }) => ({ ...step, ...cutToCodePoints(redact(raw), this.deps.limits.textLength) })),
      earlierSteps: all.length - shown.length,
    };
  }

  /**
   * The side of a note, by its author's membership now (ADR-0056 §1: only the two sides write notes): the help desk first, then any team the escalation passed
   * through. An author in neither (who left the team) gets `null`, never a guess. Each team is read once for all the escalations.
   */
  private async noteSides(escalations: readonly Escalation[]): Promise<(escalation: EscalationSnapshot, authorId: string) => EscalationDialogueSide | null> {
    const snapshots = escalations.map((escalation) => escalation.toSnapshot());
    const teamIds = [...new Set(snapshots.filter((snapshot) => snapshot.notes.length > 0).flatMap((snapshot) => [snapshot.ownerTeamId, ...snapshot.legs.map((leg) => leg.teamId)]))];
    const found = await Promise.all(teamIds.map(async (teamId) => [teamId, (await this.deps.teams.find(teamId)).map((team) => team.memberIds).unwrapOr([])] as const));
    const members = new Map<string, readonly string[]>(found);
    const isMember = (teamId: string, agentId: string): boolean => members.get(teamId)?.includes(agentId) ?? false;
    return (escalation, authorId) => {
      if (isMember(escalation.ownerTeamId, authorId)) return 'HELP_DESK';
      return escalation.legs.some((leg) => isMember(leg.teamId, authorId)) ? 'TEAM' : null;
    };
  }
}

/**
 * Every step of an escalation with text, oldest first, in the panel's order for steps of the same instant (the opening, the redirects, each question with its
 * answer, the notes, the closure). The opening is the help desk's (reason and summary); a question, a redirect and a closure are the team's; an answer is the
 * help desk's. A question not answered yet has no answer step.
 */
function stepsOf(snapshot: EscalationSnapshot, sideOf: (escalation: EscalationSnapshot, authorId: string) => EscalationDialogueSide | null): RawStep[] {
  const steps: RawStep[] = [{ kind: 'OPENED', side: 'HELP_DESK', at: snapshot.openedAt, raw: [snapshot.reason, snapshot.summary].filter((text) => text !== '').join('\n\n') }];
  for (const leg of snapshot.legs.slice(1)) if (leg.reason !== null) steps.push({ kind: 'REDIRECTED', side: 'TEAM', at: leg.startedAt, raw: leg.reason });
  for (const request of snapshot.informationRequests) {
    steps.push({ kind: 'INFORMATION_REQUESTED', side: 'TEAM', at: request.askedAt, raw: request.question });
    if (request.answer !== null) steps.push({ kind: 'INFORMATION_PROVIDED', side: 'HELP_DESK', at: request.answeredAt ?? request.askedAt, raw: request.answer });
  }
  for (const note of snapshot.notes) steps.push({ kind: 'ESCALATION_NOTE', side: sideOf(snapshot, note.authorId), at: note.createdAt, raw: note.body });
  if (snapshot.closure !== null) steps.push({ kind: snapshot.closure.kind, side: 'TEAM', at: snapshot.closure.at, raw: snapshot.closure.text });
  return steps.map((step, order) => ({ step, order })).sort((a, b) => a.step.at.getTime() - b.step.at.getTime() || a.order - b.order).map(({ step }) => step);
}
