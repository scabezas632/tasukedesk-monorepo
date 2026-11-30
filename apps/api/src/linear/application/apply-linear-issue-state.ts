import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { LinearConnectionRepository } from '../domain/linear-connection.repository.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import { LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearConnectionRevokedError, LinearUnavailableError } from '../domain/linear.errors.js';
import type { LinearAccess, LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { LINEAR_COPY } from './linear-copy.js';
import type { LinearIssueChange } from './linear-webhook-events.js';
import { failureOf } from './open-linear-issue.js';
import type { LinearComments } from './ports/linear-comments.js';
import { linearIssueStateChangeKey } from './ports/linear-issue-state-changes.js';
import type { LinearIssueStateChangeOutcome, LinearIssueStateChanges } from './ports/linear-issue-state-changes.js';
import type { LinearTicketStatusReader } from './ports/linear-ticket-statuses.js';
import type { LinearIntegrationActor, LinearTicketTransitions, LinearTransitionRefusal } from './ports/linear-ticket-transitions.js';
import type { LinearAgentActor, LinearAgentDirectory } from './ports/linear-ticket-writer.js';
import type { LinearUsers } from './ports/linear-users.js';

/**
 * What an id is derived for: the refused change's note in the ticket, the comment that answers a person with no agent account on the issue, or (ADR-0124 §8)
 * the last comment on the issue of a ticket moved to another product.
 */
export type LinearDerivedIdPurpose = 'NOTE' | 'NOTICE' | 'MOVE_NOTICE';

export interface ApplyLinearIssueStateDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly connections: Pick<LinearConnectionRepository, 'find'>;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByLinearIssue'>;
  readonly tickets: LinearTicketStatusReader;
  readonly changes: LinearIssueStateChanges;
  readonly users: LinearUsers;
  readonly agents: LinearAgentDirectory;
  readonly transitions: LinearTicketTransitions;
  readonly comments: LinearComments;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  /** A UUID v4 derived from the change's key, the same on every try: the note's id in Tasuke and the comment's id in Linear (`CommentCreateInput.id`). */
  readonly derivedId: (purpose: LinearDerivedIdPurpose, key: string) => string;
}

/** A change of an issue, as a verified delivery brought it, in the organization its workspace resolved to. */
export interface ApplyLinearIssueStateCommand {
  readonly tenantId: TenantId;
  /** The workspace of the delivery: the issue, the product's link and the connection must all be of it. */
  readonly workspaceId: string;
  /** The delivery: the correlation of what the change writes, never part of its key (the header is not signed, and a replay carries a new one). */
  readonly deliveryId: string;
  readonly change: LinearIssueChange;
}

/**
 * Why nothing was done, a closed set (safe to log): not a change of the state; already acted on (whatever delivery brings it); no ticket's created issue
 * (or the ticket is gone); another workspace; the product no longer linked or the ticket moved to another product; the ticket out of its workflow; a state
 * without a row in the product's table; the ticket in that status already; an actor of a kind Tasuke does not know; a change of the app itself.
 */
export type ApplyLinearIssueStateSkip =
  | 'NOT_A_STATE_CHANGE'
  | 'ALREADY_HANDLED'
  | 'NO_ISSUE'
  | 'WORKSPACE_MISMATCH'
  | 'NOT_LINKED'
  | 'NOT_IN_WORKFLOW'
  | 'NOT_MAPPED'
  | 'ALREADY_THERE'
  | 'UNKNOWN_ACTOR'
  | 'OWN_CHANGE';

export type ApplyLinearIssueStateOutcome =
  | { readonly kind: 'APPLIED'; readonly toStatusId: string; readonly by: 'AGENT' | 'INTEGRATION' }
  | { readonly kind: 'REFUSED'; readonly reason: Exclude<LinearTransitionRefusal, 'CONFLICT'> }
  | { readonly kind: 'AUTHOR_UNMAPPED' }
  | { readonly kind: 'SKIPPED'; readonly reason: ApplyLinearIssueStateSkip };

export type ApplyLinearIssueStateError = LinearAccessError | LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError | ConcurrencyError;

type Outcome = Result<ApplyLinearIssueStateOutcome, ApplyLinearIssueStateError>;
const skipped = (reason: ApplyLinearIssueStateSkip): Outcome => Ok({ kind: 'SKIPPED', reason });

/** The ticket and its issue, once resolved and checked. */
interface Target {
  readonly key: string;
  readonly ticketId: string;
  readonly productId: string;
  readonly linearIssueId: string;
  readonly linearStateId: string;
  readonly toStatusId: string;
  readonly integration: LinearIntegrationActor;
}

/** Who applies the change: the agent a person of Linear is, the integration's actor for no person, or nobody (a person with no agent account). */
type Mover = { readonly kind: 'AGENT'; readonly actor: LinearAgentActor } | { readonly kind: 'INTEGRATION' } | { readonly kind: 'UNMAPPED' };

/**
 * ADR-0124 §6 with ADR-0126: a change of a ticket's issue's state made in Linear moves the ticket, through `TransitionTicket` only, by Tasuke's own rules.
 * 1. Only an update that moved the state counts (`updatedFrom.stateId`). Its key (`linearIssueStateChangeKey`) is made of signed fields only: a change acted
 *    on is recorded under it, so a redelivery or a replay with a new `Linear-Delivery` (not signed) never acts twice.
 * 2. The issue is a ticket's CREATED issue, the product is still linked, the organization CONNECTED (the access tokens say), all of the delivery's workspace,
 *    and the ticket is still in that product's workflow.
 * 3. The new state goes through the product's Linear → Tasuke table: no row, nothing (golden rule 5: the status catalog decides). The ticket in that status
 *    already is nothing to do: that is also how the change Tasuke pushed to Linear (T7a) is never applied back.
 * 4. Who moves: a user of the workspace is asked of Linear (an app's user is no person); a person maps by the address Linear has now to an ACTIVE agent, whose
 *    roles and teams come from Tasuke (golden rule 9), and that agent moves the ticket. No person (an app, an integration, Linear's own automation): the
 *    integration's actor, built here from the connection and the product's link, never from the webhook. A person with no agent account (an external user
 *    included): nothing changes and the issue gets one comment by the app, with an id derived from the key, found again rather than posted twice.
 * 5. A refusal of Tasuke's rules (open escalations, golden rule 6, or any other of the flow) leaves the ticket as it is: one internal note by the
 *    integration's actor, with fixed words and an id derived from the key, explains it. The move and its record, or the note and its record, are ONE unit of
 *    work. A ticket that changed meanwhile, or a concurrent run, is a conflict for the task to try again.
 * Nothing is logged here; the outcome is ids and closed sets, never a person's address.
 */
export class ApplyLinearIssueState {
  constructor(private readonly deps: ApplyLinearIssueStateDeps) {}

  async execute(command: ApplyLinearIssueStateCommand): Promise<Outcome> {
    const { deps } = this;
    const { change } = command;
    if (change.action !== 'update' || change.previousStateId === null || change.previousStateId === change.stateId) return skipped('NOT_A_STATE_CHANGE');
    const key = linearIssueStateChangeKey(change.issueId, change.updatedAt, change.changedAt, change.previousStateId, change.stateId);
    if ((await deps.changes.find(key)).isSome()) return skipped('ALREADY_HANDLED');

    const found = await deps.ticketIssues.findByLinearIssue(change.issueId);
    const created = found.isSome() ? found.unwrap().created : undefined;
    if (found.isNone() || created === undefined) return skipped('NO_ISSUE');
    const issue = found.unwrap();
    if (issue.target.workspaceId !== command.workspaceId) return skipped('WORKSPACE_MISMATCH');
    const linked = await deps.links.findByProduct(issue.productId);
    if (linked.isNone()) return skipped('NOT_LINKED');
    const { settings } = linked.unwrap();
    if (settings.workspaceId !== command.workspaceId) return skipped('WORKSPACE_MISMATCH');
    const access = await deps.accessTokens.accessToken(command.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    const connection = await deps.connections.find();
    if (access.unwrap().workspaceId !== command.workspaceId || connection.isNone() || connection.unwrap().workspace.id !== command.workspaceId) return skipped('WORKSPACE_MISMATCH');

    const ticket = await deps.tickets.statusOf(issue.ticketId);
    if (ticket.isNone()) return skipped('NO_ISSUE');
    const { productId, statusId } = ticket.unwrap();
    if (productId !== issue.productId) return skipped('NOT_LINKED'); // moved to another product (ADR-0124 §8): the issue is no longer its
    if (statusId === null) return skipped('NOT_IN_WORKFLOW');
    const row = settings.statusesFromLinear.find((candidate) => candidate.linearStateId === change.stateId);
    if (row === undefined) return skipped('NOT_MAPPED');
    if (row.statusId === statusId) return skipped('ALREADY_THERE');
    if (change.actor.kind === 'UNKNOWN') return skipped('UNKNOWN_ACTOR');
    if (change.actor.kind === 'USER' && change.actor.userId === access.unwrap().appActorId) return skipped('OWN_CHANGE');

    const integration: LinearIntegrationActor = { type: 'INTEGRATION', tenantId: command.tenantId, integration: 'LINEAR', productId: issue.productId, connectionId: connection.unwrap().id };
    const target: Target = { key, ticketId: issue.ticketId, productId: issue.productId, linearIssueId: created.id, linearStateId: change.stateId, toStatusId: row.statusId, integration };
    const mover = await this.moverOf(change, access.unwrap());
    if (mover.isErr()) return Err(mover.unwrapErr());
    const who = mover.unwrap();
    if (who.kind === 'UNMAPPED') return this.answerUnmapped(target, access.unwrap());
    return this.move(target, who.kind === 'AGENT' ? who.actor : integration, command.deliveryId);
  }

  private async moverOf(change: LinearIssueChange, access: LinearAccess): Promise<Result<Mover, ApplyLinearIssueStateError>> {
    const { actor } = change;
    if (actor.kind === 'APP' || actor.kind === 'NONE') return Ok({ kind: 'INTEGRATION' });
    if (actor.kind !== 'USER') return Ok({ kind: 'UNMAPPED' }); // an external user: a person, never an agent of Tasuke
    const user = await this.deps.users.findUser(access.accessToken, actor.userId, this.deps.clock.now());
    if (user.kind !== 'OK') return Err(failureOf(user));
    if (user.value === null) return Ok({ kind: 'UNMAPPED' });
    if (user.value.app) return Ok({ kind: 'INTEGRATION' });
    const agent = await this.deps.agents.activeAgentByEmail(user.value.email);
    return Ok(agent.isSome() ? { kind: 'AGENT', actor: agent.unwrap() } : { kind: 'UNMAPPED' });
  }

  /** The move and its record in one unit of work; a refusal rolls it back, then the note and its record in another. */
  private async move(target: Target, actor: LinearAgentActor | LinearIntegrationActor, correlationId: string): Promise<Outcome> {
    const { deps } = this;
    const moved = await deps.unitOfWork.run(async (): Promise<Result<void, LinearTransitionRefusal | ConcurrencyError>> => {
      const transition = await deps.transitions.transition({ actor, ticketId: target.ticketId, toStatusId: target.toStatusId, correlationId });
      if (transition.isErr()) return transition;
      return this.recorded(target, 'APPLIED');
    });
    if (moved.isOk()) return Ok({ kind: 'APPLIED', toStatusId: target.toStatusId, by: actor.type === 'AGENT' ? 'AGENT' : 'INTEGRATION' });
    const refusal = moved.unwrapErr();
    if (refusal instanceof ConcurrencyError) return Err(refusal);
    if (refusal === 'CONFLICT') return Err(new ConcurrencyError('Ticket', target.ticketId));

    const noted = await deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const body = refusal === 'OPEN_ESCALATIONS' ? LINEAR_COPY.stateChangeRefusedOpenEscalations : LINEAR_COPY.stateChangeRefusedNotAllowed;
      const note = await deps.transitions.addRefusalNote({ actor: target.integration, ticketId: target.ticketId, noteId: deps.derivedId('NOTE', target.key), body, correlationId });
      if (note.isErr() && note.unwrapErr() === 'CONFLICT') return Err(new ConcurrencyError('Ticket', target.ticketId));
      return this.recorded(target, 'REFUSED'); // a ticket that takes no note any more (closed) keeps the refusal without one
    });
    return noted.isErr() ? Err(noted.unwrapErr()) : Ok({ kind: 'REFUSED', reason: refusal });
  }

  /**
   * The issue's comment by the app (no `createAsUser`), with the id derived from the key: found if an earlier try posted it, else posted; a refused create is
   * read back before it is believed. Then the change is recorded. Any failure of Linear records nothing, for the next try.
   */
  private async answerUnmapped(target: Target, access: LinearAccess): Promise<Outcome> {
    const { comments, clock } = this.deps;
    const now = clock.now();
    const id = this.deps.derivedId('NOTICE', target.key);
    const before = await comments.findComment(access.accessToken, id, now);
    if (before.kind !== 'OK') return Err(failureOf(before));
    if (before.value === null) {
      const posted = await comments.createComment(access.accessToken, { id, issueId: target.linearIssueId, body: LINEAR_COPY.stateChangeUnmapped }, now);
      if (posted.kind === 'UNEXPECTED') {
        const after = await comments.findComment(access.accessToken, id, now);
        if (after.kind !== 'OK') return Err(failureOf(after));
        if (after.value === null) return Err(new LinearUnexpectedResponseError());
      } else if (posted.kind !== 'OK') return Err(failureOf(posted));
    }
    const recorded = await this.deps.unitOfWork.run(() => this.recorded(target, 'AUTHOR_UNMAPPED'));
    return recorded.isErr() ? Err(recorded.unwrapErr()) : Ok({ kind: 'AUTHOR_UNMAPPED' });
  }

  private recorded(target: Target, outcome: LinearIssueStateChangeOutcome): Promise<Result<void, ConcurrencyError>> {
    return this.deps.changes.record({ key: target.key, ticketId: target.ticketId, linearIssueId: target.linearIssueId, linearStateId: target.linearStateId, outcome, recordedAt: this.deps.clock.now() });
  }
}
