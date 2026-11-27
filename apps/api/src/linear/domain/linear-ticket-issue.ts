import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isLinearId } from './linear-ids.js';
import { LinearUnexpectedResponseError } from './linear.errors.js';

/** ADR-0124 §2: the issue of a ticket exists in Linear, linked to the ticket. */
export const LINEAR_ISSUE_CREATED = 'linear.issue-created';
export const LINEAR_TICKET_ISSUE_AGGREGATE = 'LinearTicketIssue';

/** `PENDING`: reserved, the id chosen, Linear not yet known to have it. `CREATED`: Linear has it. (T8 adds the end of the sync on a move.) */
export type LinearTicketIssueStatus = 'PENDING' | 'CREATED';
export const LINEAR_TICKET_ISSUE_STATUSES: readonly LinearTicketIssueStatus[] = ['PENDING', 'CREATED'];

/** Where the issue goes: the workspace and team of the product's link when it was reserved, and its project if any. */
export interface LinearTicketIssueTarget {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly projectId: string | null;
}

/** The issue as Linear answered it: its id, its identifier (`ENG-123`) and its address. */
export interface LinearCreatedIssue {
  readonly id: string;
  readonly identifier: string;
  readonly url: string;
}

export interface LinearTicketIssueSnapshot extends LinearTicketIssueTarget {
  readonly id: string;
  readonly version: number;
  readonly ticketId: string;
  readonly productId: string;
  /** The UUID v4 Linear is asked to give the issue (`IssueCreateInput.id`), then the id Linear answered with. */
  readonly linearIssueId: string;
  readonly identifier: string | null;
  readonly url: string | null;
  readonly status: LinearTicketIssueStatus;
  readonly requestedAt: Date;
  /** The agent who asked for it (the manual action); `null` for the automatic issue of a new ticket. */
  readonly requestedBy: string | null;
  readonly createdAt: Date | null;
}

/** A team key, a dash and a number, as Linear writes an identifier. */
const IDENTIFIER = /^[A-Za-z0-9]{1,16}-\d{1,10}$/;
const MAX_URL_LENGTH = 2048;
const isHttpsUrl = (value: string): boolean => value.length <= MAX_URL_LENGTH && URL.canParse(value) && new URL(value).protocol === 'https:';

export interface LinearTicketIssueReservation {
  readonly ticketId: string;
  readonly productId: string;
  readonly linearIssueId: string;
  readonly target: LinearTicketIssueTarget;
}

/**
 * The link of a ticket to its Linear issue (ADR-0124 §2), one per ticket, in its own collection: no ticket document changes shape. It is reserved before
 * Linear is asked, with the id Linear is asked to use, so asking again after a lost answer finds that issue rather than creating a second one. Only ids,
 * the identifier and the address are kept: nothing of the ticket's text.
 */
export class LinearTicketIssue extends AggregateRoot<string> {
  private constructor(private state: LinearTicketIssueSnapshot) {
    super(state.id, state.version);
  }

  static reserve(input: LinearTicketIssueReservation, ctx: DomainContext): Result<LinearTicketIssue, LinearUnexpectedResponseError> {
    const { target } = input;
    const ids = [input.linearIssueId, target.workspaceId, target.teamId, ...(target.projectId === null ? [] : [target.projectId])];
    if (!ids.every(isLinearId)) return Err(new LinearUnexpectedResponseError());
    return Ok(
      new LinearTicketIssue({
        id: ctx.nextId(),
        version: 0,
        ticketId: input.ticketId,
        productId: input.productId,
        linearIssueId: input.linearIssueId,
        ...target,
        identifier: null,
        url: null,
        status: 'PENDING',
        requestedAt: ctx.now,
        requestedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null,
        createdAt: null,
      }),
    );
  }

  static fromSnapshot(snapshot: LinearTicketIssueSnapshot): LinearTicketIssue {
    return new LinearTicketIssue({ ...snapshot });
  }

  get ticketId(): string {
    return this.state.ticketId;
  }

  get linearIssueId(): string {
    return this.state.linearIssueId;
  }

  get status(): LinearTicketIssueStatus {
    return this.state.status;
  }

  get target(): LinearTicketIssueTarget {
    const { workspaceId, teamId, projectId } = this.state;
    return { workspaceId, teamId, projectId };
  }

  /** The issue Linear has; `undefined` while pending. */
  get created(): LinearCreatedIssue | undefined {
    const { status, linearIssueId, identifier, url } = this.state;
    return status === 'CREATED' && identifier !== null && url !== null ? { id: linearIssueId, identifier, url } : undefined;
  }

  /**
   * Linear has the issue: kept with its identifier and address, and `linear.issue-created` recorded once. An answer that is not an id, an identifier and an
   * https address is refused (it would end up in the panel as a link), and the issue stays pending.
   */
  markCreated(issue: LinearCreatedIssue, ctx: DomainContext): Result<void, LinearUnexpectedResponseError> {
    if (this.state.status === 'CREATED') return Ok(undefined);
    if (!isLinearId(issue.id) || !IDENTIFIER.test(issue.identifier) || !isHttpsUrl(issue.url)) return Err(new LinearUnexpectedResponseError());
    this.state = { ...this.state, linearIssueId: issue.id, identifier: issue.identifier, url: issue.url, status: 'CREATED', createdAt: ctx.now };
    const { ticketId, productId, workspaceId, teamId } = this.state;
    this.record(
      eventOf(LINEAR_ISSUE_CREATED, { type: LINEAR_TICKET_ISSUE_AGGREGATE, id: this.id, productId }, { ticketIssueId: this.id, ticketId, productId, workspaceId, linearTeamId: teamId, linearIssueId: issue.id }, ctx),
    );
    return Ok(undefined);
  }

  toSnapshot(): LinearTicketIssueSnapshot {
    return { ...this.state, version: this.version };
  }
}
