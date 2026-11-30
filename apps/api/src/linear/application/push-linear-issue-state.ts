import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import type { LinearConnectionRevokedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { failureOf } from './open-linear-issue.js';
import type { LinearIssueStates } from './ports/linear-issue-states.js';
import type { LinearTicketStatusReader } from './ports/linear-ticket-statuses.js';

export interface PushLinearIssueStateDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
  readonly tickets: LinearTicketStatusReader;
  readonly states: LinearIssueStates;
  readonly clock: Clock;
}

export interface PushLinearIssueStateCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
}

/**
 * Why the issue was not moved, a closed set (safe to log): the ticket is gone or out of its workflow (triage, discarded); it has no created issue; its
 * product is not linked, or the issue is of another product (the ticket moved, ADR-0124 §8); the status has no row in the product's table; the link, the
 * issue and the connection are not of one workspace; Linear no longer has the issue; the issue is in that state already; or the issue's state already
 * means the ticket's status in the product's table (`ISSUE_AGREES`: the change came from Linear, or means the same there).
 */
export type PushLinearIssueStateSkip = 'NO_TICKET' | 'NOT_IN_WORKFLOW' | 'NO_ISSUE' | 'NOT_LINKED' | 'NOT_MAPPED' | 'WORKSPACE_MISMATCH' | 'ISSUE_GONE' | 'ALREADY_THERE' | 'ISSUE_AGREES';

export type PushLinearIssueStateOutcome = { readonly kind: 'MOVED'; readonly linearStateId: string } | { readonly kind: 'SKIPPED'; readonly reason: PushLinearIssueStateSkip };

export type PushLinearIssueStateError = LinearAccessError | LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError;

type Outcome = Result<PushLinearIssueStateOutcome, PushLinearIssueStateError>;
const skipped = (reason: PushLinearIssueStateSkip): Outcome => Ok({ kind: 'SKIPPED', reason });

/**
 * ADR-0124 §6: the status of a ticket, pushed to its Linear issue through the product's table (Tasuke status → Linear state; no row, no sync). Everything is
 * read again when it runs, the ticket's status too: the status it is in NOW is pushed, whatever status the event that asked named, so a later move wins.
 * 1. The ticket is in a product's workflow, has a CREATED issue of THAT product, the product is linked, the status has a row, and the link, the issue and the
 *    organization's connection (CONNECTED: the access tokens say) are all of one workspace.
 * 2. The issue's state is read from Linear. In that state already: nothing to do. In a state the product's OTHER table (Linear state → Tasuke status) maps to
 *    the ticket's status: nothing to do either. That is the loop prevention of a change Tasuke applied because of a Linear webhook: the issue already stands
 *    for the status, and pushing the table's state could undo the person's choice in Linear (two Linear states may mean one Tasuke status). It needs no record
 *    of where a change came from, and a change made in both at once settles too. Linear's own echo of the move below is dropped at intake (own actor).
 * 3. `issueUpdate(id, { stateId })` as the app. Any failure of Linear is answered for the task to decide; nothing is written in Tasuke.
 */
export class PushLinearIssueState {
  constructor(private readonly deps: PushLinearIssueStateDeps) {}

  async execute(command: PushLinearIssueStateCommand): Promise<Outcome> {
    const { deps } = this;
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return skipped('NO_TICKET');
    const found = await deps.tickets.statusOf(ticketId);
    if (found.isNone()) return skipped('NO_TICKET');
    const { productId, statusId } = found.unwrap();
    if (productId === null || statusId === null) return skipped('NOT_IN_WORKFLOW');
    const ticketIssue = await deps.ticketIssues.findByTicket(ticketId);
    const created = ticketIssue.isSome() ? ticketIssue.unwrap().created : undefined;
    if (ticketIssue.isNone() || created === undefined) return skipped('NO_ISSUE');
    const issue = ticketIssue.unwrap();
    if (issue.productId !== productId) return skipped('NOT_LINKED'); // the issue is in the team of the product it was created for (ADR-0124 §8)
    const linked = await deps.links.findByProduct(productId);
    if (linked.isNone()) return skipped('NOT_LINKED');
    const { settings } = linked.unwrap();
    const row = settings.statusesToLinear.find((candidate) => candidate.statusId === statusId);
    if (row === undefined) return skipped('NOT_MAPPED');
    const access = await deps.accessTokens.accessToken(command.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    const { accessToken, workspaceId } = access.unwrap();
    if (settings.workspaceId !== workspaceId || issue.target.workspaceId !== workspaceId) return skipped('WORKSPACE_MISMATCH');

    const now = deps.clock.now();
    const current = await deps.states.stateOf(accessToken, created.id, now);
    if (current.kind !== 'OK') return Err(failureOf(current));
    if (current.value === null) return skipped('ISSUE_GONE');
    const { stateId } = current.value;
    if (stateId === row.linearStateId) return skipped('ALREADY_THERE');
    if (settings.statusesFromLinear.some((candidate) => candidate.linearStateId === stateId && candidate.statusId === statusId)) return skipped('ISSUE_AGREES');

    const moved = await deps.states.moveIssue(accessToken, created.id, row.linearStateId, now);
    if (moved.kind !== 'OK') return Err(failureOf(moved));
    return Ok({ kind: 'MOVED', linearStateId: row.linearStateId });
  }
}
