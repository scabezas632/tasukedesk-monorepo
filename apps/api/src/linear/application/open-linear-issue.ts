import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
import { LinearTicketIssue } from '../domain/linear-ticket-issue.js';
import type { LinearCreatedIssue, LinearTicketIssueTarget } from '../domain/linear-ticket-issue.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import { LinearConnectionRevokedError, LinearProductNotLinkedError, LinearTicketIssueInvalidError, LinearUnavailableError, LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { composeLinearIssue } from './linear-issue-composer.js';
import type { LinearCall, LinearIssueRef, LinearIssues } from './ports/linear-issues.js';
import type { LinearPanelLinks, LinearTicketSource } from './ports/linear-ticket-source.js';

export interface OpenLinearIssueDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly links: LinearProductLinkRepository;
  readonly ticketIssues: LinearTicketIssueRepository;
  readonly tickets: LinearTicketSource;
  readonly panel: LinearPanelLinks;
  readonly issues: LinearIssues;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  /** A UUID v4 for `IssueCreateInput.id` (Linear's format), chosen before Linear is asked. */
  readonly newIssueId: () => string;
  readonly logger: AppLogger;
}

/** The actor is the SYSTEM for the issue of a new ticket, or the agent who asked for it (authorized by the caller, `RequestLinearIssue`). */
export interface OpenLinearIssueCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly correlationId?: string;
}

/** The ticket's issue as the panel links it. `created`: this call created it; `false`: the ticket already had it. */
export interface OpenedLinearIssue {
  readonly created: boolean;
  readonly issue: { readonly identifier: string; readonly url: string };
}

export type OpenLinearIssueError =
  | TicketNotFoundError
  | LinearProductNotLinkedError
  | LinearAccessError
  | LinearUnavailableError
  | LinearUnexpectedResponseError
  | LinearTicketIssueInvalidError
  | ConcurrencyError;

const viewOf = (issue: LinearCreatedIssue): OpenedLinearIssue['issue'] => ({ identifier: issue.identifier, url: issue.url });

/** A call to Linear that did not answer as asked, as the use case's error: a refused token is the connection revoked at Linear (an administrator connects again). */
export function failureOf(call: Exclude<LinearCall<unknown>, { kind: 'OK' }>): LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError {
  switch (call.kind) {
    case 'REJECTED':
      return new LinearConnectionRevokedError();
    case 'UNEXPECTED':
      return new LinearUnexpectedResponseError();
    case 'RATE_LIMITED':
      return new LinearUnavailableError(call.retryAt, true);
    case 'UNAVAILABLE':
      return new LinearUnavailableError(call.retryAt);
  }
}

/**
 * ADR-0124 §2: the Linear issue of a ticket, created once. The issue of a new ticket of a linked product (the SYSTEM, from the scheduler's task) and the
 * «Crear issue en Linear» action of an agent for an older ticket both come here, so neither ever makes a second issue:
 * 1. A ticket that has its issue answers it, and Linear is not asked. A ticket moved to another product (its link DETACHED, ADR-0124 §8) gets none.
 * 2. The ticket, its product's link (of the workspace connected now) and a valid access token: without them nothing is reserved.
 * 3. The issue is reserved PENDING in `linear_ticket_issues` (unique per ticket) with a UUID v4 chosen now, and Linear is asked to create the issue with that
 *    id (`IssueCreateInput.id`). A retry after a lost answer (the task, or a second click) reads that id back first, so it finds the issue it created; a
 *    create Linear refuses is read back too before it is believed.
 *    A pending reservation of an earlier try is aimed at the product's link of now first (`retarget`): a ticket moved, a link changed or another workspace
 *    connected never leaves it asking a workspace for a team it does not have.
 * 4. The panel link is pinned on the issue (`attachmentCreate`, one per issue and URL), and the reservation becomes CREATED with `linear.issue-created`. A
 *    link Linear refuses for good (`UNEXPECTED`) is logged and the issue kept: it exists, and its description links the ticket too.
 * Any other failure of Linear leaves the reservation PENDING for the next try. The log names ids and closed sets only (golden rule 7).
 */
export class OpenLinearIssue {
  constructor(private readonly deps: OpenLinearIssueDeps) {}

  async execute(command: OpenLinearIssueCommand): Promise<Result<OpenedLinearIssue, OpenLinearIssueError>> {
    const { deps } = this;
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return Err(new TicketNotFoundError());
    const existing = await deps.ticketIssues.findByTicket(ticketId);
    // ADR-0124 §8: the ticket moved to another product and the sync with its issue ended; the new ticket gets one of its own, this one never a second.
    if (existing.isSome() && existing.unwrap().status === 'DETACHED') return Err(new LinearProductNotLinkedError('TICKET_MOVED'));
    if (existing.isSome() && existing.unwrap().status === 'REMOVED') return Err(new LinearProductNotLinkedError('ISSUE_REMOVED'));
    const known = existing.isSome() ? existing.unwrap().created : undefined;
    if (known !== undefined) return Ok({ created: false, issue: viewOf(known) });

    const found = await deps.tickets.contentOf(ticketId);
    if (found.isNone()) return Err(new TicketNotFoundError());
    const content = found.unwrap();
    const { productId } = content;
    if (productId === null) return Err(new LinearProductNotLinkedError('NO_PRODUCT'));
    const access = await deps.accessTokens.accessToken(command.actor.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    const { accessToken, workspaceId } = access.unwrap();
    const linked = await deps.links.findByProduct(productId);
    if (linked.isNone()) return Err(new LinearProductNotLinkedError('NOT_LINKED'));
    const settings = linked.unwrap().settings;
    if (settings.workspaceId !== workspaceId) return Err(new LinearProductNotLinkedError('WORKSPACE_MISMATCH'));

    const ctx = deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const target: LinearTicketIssueTarget = { workspaceId, teamId: settings.team.id, projectId: settings.project === null ? null : settings.project.id };
    let pending: LinearTicketIssue;
    if (existing.isSome()) {
      pending = existing.unwrap();
      if (!pending.isAimedAt(productId, target)) {
        const retargeted = pending.retarget({ productId, target, linearIssueId: deps.newIssueId() });
        if (retargeted.isErr()) return Err(retargeted.unwrapErr());
        const saved = await deps.ticketIssues.save(pending);
        // Another run changed the reservation meanwhile: its issue if it created one, else the conflict for the task to retry.
        if (saved.isErr()) return this.theirsOr(ticketId, saved.unwrapErr());
        const stored = await deps.ticketIssues.findByTicket(ticketId);
        if (stored.isNone()) return Err(new ConcurrencyError('LinearTicketIssue', ticketId));
        pending = stored.unwrap();
      }
    } else {
      const reserved = LinearTicketIssue.reserve({ ticketId, productId, linearIssueId: deps.newIssueId(), target }, ctx);
      if (reserved.isErr()) return Err(reserved.unwrapErr());
      const saved = await deps.ticketIssues.save(reserved.unwrap());
      if (saved.isErr() && !(saved.unwrapErr() instanceof ConcurrencyError)) return Err(saved.unwrapErr());
      // Saved, or another request reserved the ticket first: either way the stored reservation is the one to go on with.
      const stored = await deps.ticketIssues.findByTicket(ticketId);
      if (stored.isNone()) return Err(new ConcurrencyError('LinearTicketIssue', ticketId));
      pending = stored.unwrap();
      const won = pending.created;
      if (won !== undefined) return Ok({ created: false, issue: viewOf(won) });
    }

    const now = deps.clock.now();
    const ticketUrl = await deps.panel.ticketUrl(command.actor.tenantId, ticketId, productId);
    const draft = composeLinearIssue({ content, ticketUrl, includeFirstMessage: settings.content.publicMessages });
    const issue = await this.issueOf(accessToken, pending, draft, now);
    if (issue.isErr()) return this.failed(issue.unwrapErr(), ticketId, pending.linearIssueId);
    const ref = issue.unwrap();
    if (draft.link !== null) {
      const linkedUrl = await deps.issues.linkUrl(accessToken, { issueId: ref.id, ...draft.link }, now);
      if (linkedUrl.kind === 'UNEXPECTED') deps.logger.warn('linear_issue_link_not_attached', { ticketId, linearIssueId: ref.id, code: new LinearUnexpectedResponseError().code });
      else if (linkedUrl.kind !== 'OK') return this.failed(failureOf(linkedUrl), ticketId, ref.id);
    }

    const marked = pending.markCreated(ref, ctx);
    if (marked.isErr()) return this.failed(marked.unwrapErr(), ticketId, ref.id);
    const saved = await deps.ticketIssues.save(pending);
    // A concurrent run marked it first: its issue is the same one (the same reserved id).
    if (saved.isErr()) return this.theirsOr(ticketId, saved.unwrapErr());
    deps.logger.info('linear_issue_created', { ticketId, productId, linearIssueId: ref.id });
    return Ok({ created: true, issue: viewOf(ref) });
  }

  /** The reserved issue: found by its id if an earlier try created it, else created with that id; a refused create is read back before it is believed. */
  private async issueOf(accessToken: string, pending: LinearTicketIssue, draft: { readonly title: string; readonly description: string }, now: Date): Promise<Result<LinearIssueRef, ReturnType<typeof failureOf>>> {
    const { issues } = this.deps;
    const id = pending.linearIssueId;
    const before = await issues.findIssue(accessToken, id, now);
    if (before.kind !== 'OK') return Err(failureOf(before));
    if (before.value !== null) return Ok(before.value);
    const { teamId, projectId } = pending.target;
    const created = await issues.createIssue(accessToken, { id, teamId, projectId, title: draft.title, description: draft.description }, now);
    if (created.kind === 'OK') return Ok(created.value);
    if (created.kind !== 'UNEXPECTED') return Err(failureOf(created));
    const after = await issues.findIssue(accessToken, id, now);
    if (after.kind !== 'OK') return Err(failureOf(after));
    return after.value === null ? Err(new LinearUnexpectedResponseError()) : Ok(after.value);
  }

  /** After a lost race: the issue the other run created, or the conflict when it created none. */
  private async theirsOr(ticketId: string, conflict: ConcurrencyError): Promise<Result<OpenedLinearIssue, ConcurrencyError>> {
    const again = await this.deps.ticketIssues.findByTicket(ticketId);
    const theirs = again.isSome() ? again.unwrap().created : undefined;
    return theirs === undefined ? Err(conflict) : Ok({ created: false, issue: viewOf(theirs) });
  }

  private failed<E extends OpenLinearIssueError>(error: E, ticketId: string, linearIssueId: string): Result<never, E> {
    this.deps.logger.warn('linear_issue_not_created', { ticketId, linearIssueId, code: error.code });
    return Err(error);
  }
}
