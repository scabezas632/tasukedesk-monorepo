import type { CopyRemoval } from '../../privacy/application/ports/external-copies.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { LinearCommentLinkRepository } from '../domain/linear-comment-link.repository.js';
import type { LinearCommentRefusalRepository } from '../domain/linear-comment-refusal.repository.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import { LinearUnavailableError, LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearAccessTokens } from './linear-access-tokens.js';
import { LINEAR_COPY } from './linear-copy.js';
import { linearIssueTitle } from './linear-issue-composer.js';
import type { LinearComments } from './ports/linear-comments.js';
import type { LinearIssueComment, LinearIssueToRemove, LinearRemovalCall, LinearRemovals } from './ports/linear-removals.js';

/** The most calls to Linear of one run, well under the lease of its task; with more left it is asked again. */
const CALLS_PER_RUN = 40;
/** When to go on, or to try again after a rate limit Linear did not date. */
const NEXT_RUN_MS = 60_000;

/** Every notice Tasuke gives in fixed words, also the two that only the ticket is told today: nobody else writes them, so they are its own even without anything kept of them. */
const OWN_WORDS: ReadonlySet<string> = new Set([
  LINEAR_COPY.refusedUnmapped,
  LINEAR_COPY.refusedNotAllowed,
  LINEAR_COPY.stateChangeUnmapped,
  LINEAR_COPY.stateChangeRefusedOpenEscalations,
  LINEAR_COPY.stateChangeRefusedNotAllowed,
  LINEAR_COPY.ticketMovedAway,
  LINEAR_COPY.removedComment,
]);

/** All that is needed once the ticket is erased: ids, and the ticket's number, which is what the issue's title keeps. */
export interface LinearCopyTrace {
  readonly ticketId: string;
  readonly issueId: string;
  readonly workspaceId: string;
  readonly number?: string | undefined;
  /** Linear had it: when it shows no issue now, it is not known to be gone. Without it the issue may never have been created. */
  readonly created?: 'YES' | undefined;
  /** Only these comments, of some messages of a ticket that stays: the issue is not touched. */
  readonly commentIds?: readonly string[] | undefined;
}

export interface RemoveLinearCopyCommand {
  readonly tenantId: TenantId;
  readonly trace: LinearCopyTrace;
  /** ADR-0191 §7: the whole issue goes, and not only what Tasuke wrote in it. */
  readonly deleteIssue: boolean;
}

export interface RemoveLinearCopyDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket' | 'save'>;
  readonly commentLinks: Pick<LinearCommentLinkRepository, 'postedOfTicket' | 'forgetTicket' | 'forgetComments'>;
  readonly refusals: Pick<LinearCommentRefusalRepository, 'noticesOfTicket' | 'forgetTicket'>;
  readonly removals: LinearRemovals;
  readonly comments: Pick<LinearComments, 'findComment'>;
  readonly clock: Clock;
}

/** Ends a run before its work: what it answers is the outcome. */
class Halt extends Error {
  constructor(readonly removal: CopyRemoval) {
    super('halted');
  }
}

/** The calls of one run: counted, and what stops it turned into its outcome. */
class Run {
  private calls = 0;

  constructor(
    private readonly clock: Clock,
    readonly accessToken: string,
  ) {}

  /** What Linear answered; `undefined` when it refused in a way it does not say, for the caller to read back. A service that is down throws. */
  async try<T>(call: (accessToken: string, now: Date) => Promise<LinearRemovalCall<T>>): Promise<{ readonly value: T } | undefined> {
    const now = this.clock.now();
    if (this.calls >= CALLS_PER_RUN) throw new Halt({ kind: 'LATER', at: new Date(now.getTime() + NEXT_RUN_MS) });
    this.calls += 1;
    const answer = await call(this.accessToken, now);
    switch (answer.kind) {
      case 'OK':
        return { value: answer.value };
      case 'UNEXPECTED':
        return undefined;
      case 'FORBIDDEN':
        throw new Halt({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
      case 'REJECTED':
        throw new Halt({ kind: 'STOPPED', reason: 'DISCONNECTED' });
      case 'RATE_LIMITED':
        throw new Halt({ kind: 'LATER', at: answer.retryAt ?? new Date(now.getTime() + NEXT_RUN_MS) });
      case 'UNAVAILABLE':
        throw new LinearUnavailableError(answer.retryAt);
    }
  }

  async read<T>(call: (accessToken: string, now: Date) => Promise<LinearRemovalCall<T>>): Promise<T> {
    const answer = await this.try(call);
    if (answer === undefined) throw new LinearUnexpectedResponseError();
    return answer.value;
  }
}

/**
 * ADR-0191 §7: what Tasuke put in Linear about a ticket goes. The issue keeps its number as title and no description, or goes to the trash; the comments
 * Tasuke created are deleted, and one that people answered is emptied, because deleting it would delete their answers. What people wrote stays and is said.
 * Nothing is kept of how far it got: every run reads what is left outside, so doing it twice is the same as once. The links are forgotten only at the end,
 * since they say which comments are Tasuke's.
 */
export class RemoveLinearCopy {
  constructor(private readonly deps: RemoveLinearCopyDeps) {}

  async execute({ tenantId, trace, deleteIssue }: RemoveLinearCopyCommand): Promise<CopyRemoval> {
    const access = await this.deps.accessTokens.accessToken(tenantId);
    if (access.isErr()) {
      const error = access.unwrapErr();
      if (error instanceof LinearUnavailableError) {
        if (error.rateLimited) return { kind: 'LATER', at: error.retryAt ?? new Date(this.deps.clock.now().getTime() + NEXT_RUN_MS) };
        throw error;
      }
      if (error instanceof LinearUnexpectedResponseError) throw error;
      return { kind: 'STOPPED', reason: 'DISCONNECTED' };
    }
    const { accessToken, workspaceId } = access.unwrap();
    // The connection is of another workspace now: nothing here reaches the issue.
    if (workspaceId !== trace.workspaceId) return { kind: 'STOPPED', reason: 'DISCONNECTED' };
    const run = new Run(this.deps.clock, accessToken);
    try {
      return trace.commentIds === undefined ? await this.ofTicket(run, trace, deleteIssue) : await this.ofMessages(run, trace, new Set(trace.commentIds));
    } catch (error) {
      if (error instanceof Halt) return error.removal;
      throw error;
    }
  }

  private async ofTicket(run: Run, trace: LinearCopyTrace, deleteIssue: boolean): Promise<CopyRemoval> {
    const { removals } = this.deps;
    const { issueId, ticketId } = trace;
    const read = () => run.read((token, now) => removals.issueToRemove(token, issueId, now));
    const issue = await this.issueOf(run, trace);
    // Before anything of it is listed: nothing written afterwards would be seen.
    await this.close(ticketId);
    let peopleWrote = false;
    if (issue !== null && deleteIssue) {
      if (!issue.trashed && (await run.try((token, now) => removals.deleteIssue(token, issueId, now))) === undefined) {
        const after = await read();
        if (after !== null && !after.trashed) throw new LinearUnexpectedResponseError();
      }
    } else if (issue !== null) {
      // The description is one text, so what somebody added to it cannot be told apart from what Tasuke wrote: it goes whole.
      const title = trace.number === undefined || trace.number === '' ? LINEAR_COPY.removedTitle : linearIssueTitle(trace.number, '');
      if ((issue.title !== title || (issue.description ?? '') !== '') && (await run.try((token, now) => removals.blankIssue(token, issueId, title, now))) === undefined) {
        if ((await read()) !== null) throw new LinearUnexpectedResponseError();
      }
      const comments = await this.commentsOf(run, issueId);
      const ours = new Set([...(await this.deps.commentLinks.postedOfTicket(ticketId)), ...(await this.deps.refusals.noticesOfTicket(ticketId))]);
      const isOurs = (comment: LinearIssueComment): boolean => ours.has(comment.id) || OWN_WORDS.has(comment.body.trim());
      peopleWrote = comments.some((comment) => !isOurs(comment));
      await this.remove(run, comments.filter(isOurs), comments);
    }
    await this.deps.commentLinks.forgetTicket(ticketId);
    await this.deps.refusals.forgetTicket(ticketId);
    return { kind: 'REMOVED', peopleWrote };
  }

  private async ofMessages(run: Run, trace: LinearCopyTrace, wanted: ReadonlySet<string>): Promise<CopyRemoval> {
    const { issueId } = trace;
    await this.issueOf(run, trace);
    const comments = await this.commentsOf(run, issueId);
    const ours = comments.filter((comment) => wanted.has(comment.id));
    const peopleWrote = ours.some(({ id }) => comments.some((other) => other.parentId === id));
    await this.remove(run, ours, comments);
    await this.deps.commentLinks.forgetComments([...wanted]);
    return { kind: 'REMOVED', peopleWrote };
  }

  /** Linear answers the same for an issue that was deleted for good and for one in a team Tasuke does not see: a person has to look. */
  private async issueOf(run: Run, { issueId, created }: LinearCopyTrace): Promise<LinearIssueToRemove | null> {
    const issue = await run.read((token, now) => this.deps.removals.issueToRemove(token, issueId, now));
    if (issue === null && created === 'YES') throw new Halt({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
    return issue;
  }

  private async commentsOf(run: Run, issueId: string): Promise<readonly LinearIssueComment[]> {
    const all: LinearIssueComment[] = [];
    let after: string | null = null;
    do {
      const page: { readonly comments: readonly LinearIssueComment[]; readonly next: string | null } = await run.read((token, now) => this.deps.removals.commentsOf(token, issueId, after, now));
      all.push(...page.comments);
      after = page.next;
    } while (after !== null);
    return all;
  }

  private async remove(run: Run, ours: readonly LinearIssueComment[], all: readonly LinearIssueComment[]): Promise<void> {
    const { removals, comments } = this.deps;
    for (const { id, body } of ours) {
      const answered = all.some((other) => other.parentId === id);
      if (answered && body.trim() === LINEAR_COPY.removedComment) continue;
      const done = await run.try((token, now) => (answered ? removals.rewriteComment(token, id, LINEAR_COPY.removedComment, now) : removals.deleteComment(token, id, now)));
      // A refusal is believed only if the comment is still there.
      if (done === undefined && (await run.read((token, now) => comments.findComment(token, id, now))) !== null) throw new LinearUnexpectedResponseError();
    }
  }

  /** Nothing is posted in the issue of a ticket that was removed. */
  private async close(ticketId: string): Promise<void> {
    const found = await this.deps.ticketIssues.findByTicket(ticketId);
    if (found.isSome() && found.unwrap().markRemoved()) {
      const saved = await this.deps.ticketIssues.save(found.unwrap());
      if (saved.isErr()) throw saved.unwrapErr();
    }
  }
}
