import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { EscalationState } from '../domain/escalation.js';
import type { Escalation } from '../domain/escalation.js';
import { AssigneeNotInTeamError, EscalationActionNotAllowedError, EscalationFrozenError, EscalationNotFoundError, InvalidEscalationTargetError } from '../domain/escalation.errors.js';
import type {
  EscalationLimitReachedError,
  EscalationTransitionNotAllowedError,
  InvalidEscalationDataError,
  RedirectLimitReachedError,
} from '../domain/escalation.errors.js';
import type { EscalationDeps } from './escalation-deps.js';
import type { EscalationParties } from './escalation.policy.js';
import type { EscalationAgentAccess } from './ports/escalation-agent-access.js';

/** Every command on an existing escalation: an identified actor (golden rule 3) and the escalation, by the id the caller typed. */
export interface EscalationCommand {
  readonly actor: ActorRef;
  readonly escalationId: string;
  readonly correlationId?: string;
}

/** What a command answers: the escalation and the state it is in now. */
export interface EscalationChange {
  readonly escalationId: string;
  readonly state: EscalationState;
}

/** The errors every command on an existing escalation can answer. */
export type EscalationCommandError = EscalationNotFoundError | EscalationActionNotAllowedError | EscalationFrozenError | EscalationTransitionNotAllowedError | InvalidEscalationDataError | ConcurrencyError;

type Rule = 'HELP_DESK' | 'TARGET_TEAM' | 'RESOLVER' | 'EITHER_SIDE' | 'ASSIGNER' | 'RELEASER';

const partiesOf = (escalation: Escalation): EscalationParties => ({
  productId: escalation.productId,
  ownerTeamId: escalation.ownerTeamId,
  teamId: escalation.teamId,
  takerId: escalation.holderId,
});

function allowedBy(policy: EscalationDeps['policy'], rule: Rule, actor: ActorRef, parties: EscalationParties): boolean {
  switch (rule) {
    case 'HELP_DESK':
      return policy.isHelpDesk(actor, parties);
    case 'TARGET_TEAM':
      return policy.isTargetMember(actor, parties);
    case 'RESOLVER':
      return policy.canResolve(actor, parties);
    case 'EITHER_SIDE':
      return policy.canAddNote(actor, parties);
    case 'ASSIGNER':
      return policy.canAssign(actor, parties);
    case 'RELEASER':
      return policy.canRelease(actor, parties);
  }
}

/**
 * The shape every command on an existing escalation shares (architecture: load, authorize, behave, save), in this order so that nobody learns what they may
 * not: whoever may not read the escalation is told it does not exist (404); whoever reads it and may not do this gets a 403; then one whose ticket is frozen
 * takes nothing (ADR-0191 §5); the state machine comes last.
 * When the command closes the escalation, the ticket's synchronization joins the same unit of work (ADR-0055 §5): the last open escalation of a ticket closes
 * its window, and the ticket learns whether an escalation of that window was resolved.
 */
async function runCommand<T, E>(
  deps: EscalationDeps,
  command: EscalationCommand,
  rule: Rule,
  act: (escalation: Escalation, ctx: DomainContext) => Promise<Result<T, E>> | Result<T, E>,
  /** Whether the outcome changed nothing (an assignment to who holds it already): then nothing is written, not even the clocks. */
  unchanged: (outcome: T) => boolean = () => false,
): Promise<Result<T, E | EscalationCommandError>> {
  const { escalations, policy, unitOfWork, contexts } = deps;
  const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
  return unitOfWork.run(async (): Promise<Result<T, E | EscalationCommandError>> => {
    const id = canonicalUuid(command.escalationId);
    const found = id === undefined ? undefined : await escalations.findById(id);
    if (found === undefined || found.isNone()) return Err(new EscalationNotFoundError());
    const escalation = found.unwrap();
    const parties = partiesOf(escalation);
    if (!policy.canRead(command.actor, parties)) return Err(new EscalationNotFoundError());
    const allowed = allowedBy(policy, rule, command.actor, parties);
    if (!allowed) return Err(new EscalationActionNotAllowedError());
    if (await deps.tickets.isFrozen(escalation.originTicketId)) return Err(new EscalationFrozenError());
    const wasOpen = escalation.isOpen;
    const acted = await act(escalation, ctx);
    if (acted.isErr()) return acted;
    if (unchanged(acted.unwrap())) return acted;
    await deps.levelSla.follow(escalation, ctx);
    const saved = await escalations.save(escalation);
    if (saved.isErr()) return saved;
    if (wasOpen && !escalation.isOpen) {
      const synced = await closeWindows(deps, escalation, ctx);
      if (synced.isErr()) return synced;
    }
    return acted;
  });
}

/** ADR-0055 §5: every linked ticket of an escalation that just closed is told, each with its own window (`closeWindowOf`). */
async function closeWindows(deps: EscalationDeps, closed: Escalation, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
  for (const ticketId of closed.ticketIds) {
    const synced = await closeWindowOf(deps, ticketId, closed.windowKeyOf(ticketId), ctx);
    if (synced.isErr()) return synced;
  }
  return Ok(undefined);
}

/**
 * ADR-0055 §5, ADR-0066 §5: an escalation of the ticket closed, or the ticket was unlinked from one, in the window `windowKey`: whether it had no other open
 * escalation (read inside the same unit of work, which sees the save before), and whether any escalation of the same window was resolved. The ticket is always
 * told, so that closings of the same ticket conflict on it.
 */
export async function closeWindowOf(deps: EscalationDeps, ticketId: string, windowKey: string | undefined, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
  const all = await deps.escalations.findByTicket(ticketId);
  const closesWindow = !all.some((escalation) => escalation.isOpen);
  const anyResolved = all.some((escalation) => escalation.windowKeyOf(ticketId) === windowKey && escalation.state === EscalationState.RESOLVED);
  return deps.tickets.escalationClosed({ ticketId, closesWindow, anyResolved }, ctx);
}

const changed = (escalation: Escalation): EscalationChange => ({ escalationId: escalation.id, state: escalation.state });

/** "Tomar derivación" (docs/04, ADR-0055 §1): any active member of the team of the current leg, also one assigned to somebody else (ADR-0130 §2: a reservation, not a lock). */
export class TakeEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand): Promise<Result<EscalationChange, EscalationCommandError>> {
    return runCommand(this.deps, command, 'TARGET_TEAM', (escalation, ctx) => escalation.take(ctx).map(() => changed(escalation)));
  }
}

/**
 * "Asignar derivación" (ADR-0071 §2): a member of the team of the current leg, or a SUPERVISOR or more of the product, chooses who holds it among the ACTIVE
 * members of that team (§1), on the same leg. The membership is read from Tasuke when the command runs (golden rule 9): the team's members (agents leave every
 * team when deactivated or when they lose their role) and the agent's role in the product now, which also refuses one deactivated seconds ago (§7). Assigning
 * it to who holds it changes nothing and records nothing. ADR-0130 §1, §3: it never changes the state nor meets the time to take, from `PENDING` included
 * (also to oneself): that is `TakeEscalation`.
 */
export class AssignEscalation {
  constructor(
    private readonly deps: EscalationDeps,
    private readonly agents: EscalationAgentAccess,
  ) {}

  execute(command: EscalationCommand & { readonly agentId: string }): Promise<Result<EscalationChange, EscalationCommandError | AssigneeNotInTeamError>> {
    const assigned = runCommand(
      this.deps,
      command,
      'ASSIGNER',
      async (escalation, ctx): Promise<Result<EscalationChange & { readonly wrote: boolean }, EscalationCommandError | AssigneeNotInTeamError>> => {
        const agentId = canonicalUuid(command.agentId);
        if (agentId === undefined || !(await this.isActiveMember(agentId, escalation))) return Err(new AssigneeNotInTeamError());
        return escalation.assign(agentId, ctx).map((wrote) => ({ ...changed(escalation), wrote }));
      },
      (outcome) => !outcome.wrote,
    );
    return assigned.then((result) => result.map(({ escalationId, state }) => ({ escalationId, state })));
  }

  private async isActiveMember(agentId: string, escalation: Escalation): Promise<boolean> {
    const team = await this.deps.teams.find(escalation.teamId);
    if (team.isNone() || !team.unwrap().memberIds.includes(agentId)) return false;
    return (await this.agents.roleIn(agentId, escalation.productId)).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false); // ADR-0121: never a VIEWER
  }
}

/**
 * "Soltar derivación" (ADR-0071 §9): the same people who assign it let go of who holds it, back to the queue of the SAME team, untaken, on the same leg; not a
 * return (it stays with the team) nor a redirect, and the ticket does not move. The clocks are brought in line first, so the time to take stays met.
 */
export class ReleaseEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand): Promise<Result<EscalationChange, EscalationCommandError>> {
    return runCommand(this.deps, command, 'RELEASER', async (escalation, ctx) => {
      await this.deps.levelSla.follow(escalation, ctx); // the time to take is met at the take before the taker goes
      return escalation.release(ctx).map(() => changed(escalation));
    });
  }
}

/** "Solicitar información" (ADR-0055 §4): the target team asks the help desk, never the customer. The ticket does not move. */
export class RequestEscalationInformation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand & { readonly question: string }): Promise<Result<EscalationChange & { readonly requestId: string }, EscalationCommandError | EscalationLimitReachedError>> {
    return runCommand(this.deps, command, 'TARGET_TEAM', (escalation, ctx) => escalation.requestInformation(command.question, ctx).map((requestId) => ({ ...changed(escalation), requestId })));
  }
}

/** "Responder a la derivación" (`ProvideEscalationInformation`, ADR-0055 §4): the help desk that owns the ticket answers; the escalation is IN_PROGRESS again. */
export class ProvideEscalationInformation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand & { readonly answer: string }): Promise<Result<EscalationChange, EscalationCommandError>> {
    return runCommand(this.deps, command, 'HELP_DESK', (escalation, ctx) => escalation.provideInformation(command.answer, ctx).map(() => changed(escalation)));
  }
}

/** "Resolver derivación" (ADR-0055 §1): only who took it, or a member of the target team with SUPERVISOR or more. A resolution note is required. */
export class ResolveEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand & { readonly resolution: string }): Promise<Result<EscalationChange, EscalationCommandError>> {
    return runCommand(this.deps, command, 'RESOLVER', (escalation, ctx) => escalation.resolve(command.resolution, ctx).map(() => changed(escalation)));
  }
}

/** "Devolver a mesa de ayuda" (ADR-0055 §2): any member of the target team, with a reason. Terminal: the help desk opens another one if needed. */
export class ReturnEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand & { readonly reason: string }): Promise<Result<EscalationChange, EscalationCommandError>> {
    return runCommand(this.deps, command, 'TARGET_TEAM', (escalation, ctx) => escalation.returnToHelpDesk(command.reason, ctx).map(() => changed(escalation)));
  }
}

/** "Redirigir derivación" (ADR-0004, ADR-0055 §3): any member of the target team, to another team of level 2 or more of the product, with a reason; twice at most. */
export class RedirectEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  execute(
    command: EscalationCommand & { readonly teamId: string; readonly reason: string },
  ): Promise<Result<EscalationChange, EscalationCommandError | RedirectLimitReachedError | InvalidEscalationTargetError>> {
    return runCommand(this.deps, command, 'TARGET_TEAM', async (escalation, ctx): Promise<Result<EscalationChange, EscalationCommandError | RedirectLimitReachedError | InvalidEscalationTargetError>> => {
      const teamId = canonicalUuid(command.teamId);
      const team = teamId === undefined ? undefined : await this.deps.teams.find(teamId);
      if (team === undefined || team.isNone()) return Err(new InvalidEscalationTargetError('NOT_FOUND'));
      return escalation.redirect(team.unwrap(), command.reason, ctx).map(() => changed(escalation));
    });
  }
}

/** "Agregar nota a la derivación" (ADR-0056 §1): the target team or the help desk that owns the ticket, on an open escalation. Answers the id of the note. */
export class AddEscalationNote {
  constructor(private readonly deps: EscalationDeps) {}

  execute(command: EscalationCommand & { readonly body: string }): Promise<Result<{ readonly escalationId: string; readonly noteId: string }, EscalationCommandError | EscalationLimitReachedError>> {
    return runCommand(this.deps, command, 'EITHER_SIDE', (escalation, ctx) => escalation.addNote(command.body, ctx).map((noteId) => ({ escalationId: escalation.id, noteId })));
  }
}
