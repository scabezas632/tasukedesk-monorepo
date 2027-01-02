import { z } from 'zod';
import type { LinearCommentInput, LinearCommentRef, LinearComments } from '../application/ports/linear-comments.js';
import type { LinearIssueStates } from '../application/ports/linear-issue-states.js';
import type { LinearCall, LinearIssueInput, LinearIssueRef, LinearIssues, LinearLinkInput } from '../application/ports/linear-issues.js';
import type { LinearIssueComment, LinearIssueToRemove, LinearRemovalCall, LinearRemovals } from '../application/ports/linear-removals.js';
import type { LinearUserRef, LinearUsers } from '../application/ports/linear-users.js';
import { isAuthenticationRefused, isRateLimited, retryAfterOf } from './linear-oauth.client.js';
import type { LinearEndpoints } from './linear.config.js';

const TIMEOUT_MS = 10_000;

/*
 * Checked against Linear's schema (github.com/linear/linear, packages/sdk/src/schema.graphql, master 2440c73cfd29, 2026-11-27):
 * - `IssueCreateInput.id: String`: «The identifier in UUID v4 format. If none is provided, the backend will generate one.» So Tasuke chooses the id before it
 *   asks, and a lost answer is settled by reading that id back instead of creating again. What Linear answers to a second create with a taken id is not
 *   documented: any refusal is `UNEXPECTED`, and the caller reads the id back before it believes it.
 * - `IssueCreateInput { teamId: String!, projectId, title, description }`, `createAsUser` left out: the issue is the app's (ADR-0124 §2).
 *   `issueCreate(input:)` answers `IssuePayload { success, issue: Issue }`, `Issue { id identifier url }`.
 * - `Query.issues(first, includeArchived, filter: IssueFilter)`, `IssueFilter.id: IssueIDComparator { eq }`: a filter that matches nothing answers an empty
 *   page, where `Query.issue(id)` would answer an error.
 * - `attachmentCreate(input: AttachmentCreateInput!)`: «Creates an attachment, or updates the existing attachment with the same URL on the same issue»
 *   (`issueId: String!`, `url: String!`, `title: String!`, `subtitle`), answering `AttachmentPayload { success }`.
 * - ADR-0124 §4, `CommentCreateInput.id: String`: «The identifier in UUID v4 format. If none is provided, the backend will generate one», like an issue's, so a
 *   comment is reserved and read back the same way. `issueId`, `body` («The comment's message in Markdown»), `createAsUser` («Display name credited with
 *   creating the comment. Available only to OAuth applications using actor=app», which the connection is), `doNotSubscribeToIssue` («Skip automatically
 *   subscribing the author to the issue»). `displayIconUrl` (an avatar URL for `createAsUser`) is left out: Tasuke has no public avatar address to give.
 *   `commentCreate(input:)` answers `CommentPayload { success, comment: Comment! }`.
 * - `Query.comments(first, includeArchived, filter: CommentFilter)`, `CommentFilter.id: IDComparator { eq }`: an empty page for an id Linear does not have,
 *   where `Query.comment(id)` «returns an error if no accessible comment matches».
 * - ADR-0124 §3 (2026-11-29, same master): `Query.users(first, filter: UserFilter, includeDisabled)`, `UserFilter.id: IDComparator { eq }`, disabled and
 *   suspended accounts left out by default; `User { id: ID!, email: String! («The user's email address»), app: Boolean! («Whether this account represents an
 *   installed application rather than a person») }`. `Query.user(id)` answers `User!`, an error for an unknown id, so the connection is filtered instead.
 * - ADR-0124 §6 (2026-11-29, same master): `Issue.state: WorkflowState!` («The issue's current status in its team's workflow»), read through the same
 *   filtered `Query.issues`; `Mutation.issueUpdate(id: String!, input: IssueUpdateInput!): IssuePayload!` («Updates an issue … Omitted fields keep their
 *   values»), `IssueUpdateInput.stateId: String` («UUID of a status in the issue's team»), `IssuePayload { success: Boolean! }`.
 * - ADR-0191 §7 (2027-01-01): `commentDelete(id)` deletes the replies of a root comment; `commentUpdate(id, input: { body })`; `issueUpdate` with
 *   `description: ""` clears it (`null` or omitted keeps it) and an empty title is refused; `issueDelete(id)` moves to the trash for 30 days
 *   (`permanentlyDelete` needs a permission the app may lack); `Issue.trashed: Boolean`; `Comment.parentId: String`; `CommentFilter.issue`.
 */
const ISSUE_FIELDS = 'id identifier url';
const ISSUE_BY_ID_QUERY = `query TasukeIssueById($id: ID!) { issues(first: 1, includeArchived: true, filter: { id: { eq: $id } }) { nodes { ${ISSUE_FIELDS} } } }`;
const ISSUE_CREATE_MUTATION = `mutation TasukeIssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${ISSUE_FIELDS} } } }`;
const COMMENT_BY_ID_QUERY = `query TasukeCommentById($id: ID!) { comments(first: 1, includeArchived: true, filter: { id: { eq: $id } }) { nodes { id } } }`;
const COMMENT_CREATE_MUTATION = `mutation TasukeCommentCreate($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }`;
const USER_BY_ID_QUERY = `query TasukeUserById($id: ID!) { users(first: 1, filter: { id: { eq: $id } }) { nodes { id email app } } }`;
const ISSUE_STATE_QUERY = `query TasukeIssueState($id: ID!) { issues(first: 1, includeArchived: true, filter: { id: { eq: $id } }) { nodes { id state { id } } } }`;
const ISSUE_MOVE_MUTATION = `mutation TasukeIssueMove($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`;
const ATTACHMENT_CREATE_MUTATION = `mutation TasukeAttachmentCreate($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success } }`;

const ISSUE_TO_REMOVE_QUERY = `query TasukeIssueToRemove($id: ID!) { issues(first: 1, includeArchived: true, filter: { id: { eq: $id } }) { nodes { id title description trashed } } }`;
const ISSUE_COMMENTS_QUERY = `query TasukeIssueComments($id: ID!, $first: Int!, $after: String) { comments(first: $first, after: $after, includeArchived: true, filter: { issue: { id: { eq: $id } } }) { nodes { id parentId body } pageInfo { hasNextPage endCursor } } }`;
const ISSUE_BLANK_MUTATION = `mutation TasukeIssueBlank($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`;
const ISSUE_DELETE_MUTATION = `mutation TasukeIssueDelete($id: String!) { issueDelete(id: $id) { success } }`;
const COMMENT_REWRITE_MUTATION = `mutation TasukeCommentRewrite($id: String!, $input: CommentUpdateInput!) { commentUpdate(id: $id, input: $input) { success } }`;
const COMMENT_DELETE_MUTATION = `mutation TasukeCommentDelete($id: String!) { commentDelete(id: $id) { success } }`;
const COMMENTS_PAGE = 100;

const issueSchema = z.object({ id: z.string().min(1), identifier: z.string().min(1), url: z.url() });
const issueByIdSchema = z.object({ data: z.object({ issues: z.object({ nodes: z.array(issueSchema).max(1) }) }) });
const issueCreateSchema = z.object({ data: z.object({ issueCreate: z.object({ success: z.literal(true), issue: issueSchema }) }) });
const commentSchema = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) });
const commentByIdSchema = z.object({ data: z.object({ comments: z.object({ nodes: z.array(commentSchema).max(1) }) }) });
const commentCreateSchema = z.object({ data: z.object({ commentCreate: z.object({ success: z.literal(true), comment: commentSchema }) }) });
const userSchema = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/), email: z.string().min(1).max(320), app: z.boolean() });
const userByIdSchema = z.object({ data: z.object({ users: z.object({ nodes: z.array(userSchema).max(1) }) }) });
const stateIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const issueStateSchema = z.object({ data: z.object({ issues: z.object({ nodes: z.array(z.object({ id: z.string().min(1), state: z.object({ id: stateIdSchema }) })).max(1) }) }) });
const issueMoveSchema = z.object({ data: z.object({ issueUpdate: z.object({ success: z.literal(true) }) }) });
const attachmentCreateSchema = z.object({ data: z.object({ attachmentCreate: z.object({ success: z.literal(true) }) }) });
const issueToRemoveSchema = z.object({
  data: z.object({ issues: z.object({ nodes: z.array(z.object({ title: z.string(), description: z.string().nullable(), trashed: z.boolean().nullable() })).max(1) }) }),
});
const issueCommentsSchema = z.object({
  data: z.object({
    comments: z.object({
      nodes: z.array(z.object({ id: commentSchema.shape.id, parentId: z.string().nullable(), body: z.string() })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    }),
  }),
});
const succeeded = z.object({ success: z.literal(true) });
const issueBlankSchema = z.object({ data: z.object({ issueUpdate: succeeded }) });
const issueDeleteSchema = z.object({ data: z.object({ issueDelete: succeeded }) });
const commentRewriteSchema = z.object({ data: z.object({ commentUpdate: succeeded }) });
const commentDeleteSchema = z.object({ data: z.object({ commentDelete: succeeded }) });
/** A permission the grant does not have, as Linear says it (SDK `ForbiddenLinearError`): `extensions.code` `FORBIDDEN` or `type` «forbidden». */
const forbiddenSchema = z.object({ errors: z.array(z.unknown()) }).refine(({ errors }) =>
  errors.some((error) => {
    const parsed = z.object({ extensions: z.object({ code: z.string().optional(), type: z.string().optional() }) }).safeParse(error);
    return parsed.success && (parsed.data.extensions.code === 'FORBIDDEN' || parsed.data.extensions.type?.toLowerCase() === 'forbidden');
  }),
);
/** A GraphQL `errors` member with at least one error: beside `data` too, the answer is not read as whole. */
const withErrorsSchema = z.object({ errors: z.array(z.unknown()).min(1) });

/** A body that could not be read: the read failed after the headers, or the text is no JSON. */
const UNREADABLE: unique symbol = Symbol('unreadable');

/**
 * `LinearIssues`, `LinearComments`, `LinearUsers`, `LinearIssueStates` and `LinearRemovals` over Linear's GraphQL API (ADR-0124 §2, §3, §4, §6; ADR-0191 §7), with the bearer access token of the organization's connection. A 401/403, or an authentication
 * error in the GraphQL errors whatever the status, is `REJECTED`; a 429 or a
 * `RATELIMITED` error is `RATE_LIMITED` (with `Retry-After`); a 5xx, a timeout, no answer or a 200 whose body cannot be read is `UNAVAILABLE`; a GraphQL
 * error (even beside data), `success: false` or a shape it does not read is `UNEXPECTED`. Only what removes tells a missing permission apart (`FORBIDDEN`).
 * Nothing is logged: the requests carry a token and people's text.
 */
export class LinearGraphqlIssues implements LinearIssues, LinearComments, LinearUsers, LinearIssueStates, LinearRemovals {
  constructor(
    private readonly config: { readonly endpoints: Pick<LinearEndpoints, 'graphqlUrl'> },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async findIssue(accessToken: string, issueId: string, now: Date): Promise<LinearCall<LinearIssueRef | null>> {
    const answer = await this.call(accessToken, now, ISSUE_BY_ID_QUERY, { id: issueId }, issueByIdSchema);
    if (answer.kind !== 'OK') return answer;
    const [issue] = answer.value.data.issues.nodes;
    return { kind: 'OK', value: issue === undefined ? null : refOf(issue) };
  }

  async createIssue(accessToken: string, input: LinearIssueInput, now: Date): Promise<LinearCall<LinearIssueRef>> {
    const { projectId, ...rest } = input;
    const answer = await this.call(accessToken, now, ISSUE_CREATE_MUTATION, { input: projectId === null ? rest : { ...rest, projectId } }, issueCreateSchema);
    return answer.kind === 'OK' ? { kind: 'OK', value: refOf(answer.value.data.issueCreate.issue) } : answer;
  }

  async linkUrl(accessToken: string, input: LinearLinkInput, now: Date): Promise<LinearCall<void>> {
    const answer = await this.call(accessToken, now, ATTACHMENT_CREATE_MUTATION, { input: { ...input } }, attachmentCreateSchema);
    return answer.kind === 'OK' ? { kind: 'OK', value: undefined } : answer;
  }

  async stateOf(accessToken: string, issueId: string, now: Date): Promise<LinearCall<{ readonly stateId: string } | null>> {
    const answer = await this.call(accessToken, now, ISSUE_STATE_QUERY, { id: issueId }, issueStateSchema);
    if (answer.kind !== 'OK') return answer;
    const [issue] = answer.value.data.issues.nodes;
    return { kind: 'OK', value: issue === undefined ? null : { stateId: issue.state.id } };
  }

  async moveIssue(accessToken: string, issueId: string, stateId: string, now: Date): Promise<LinearCall<void>> {
    const answer = await this.call(accessToken, now, ISSUE_MOVE_MUTATION, { id: issueId, input: { stateId } }, issueMoveSchema);
    return answer.kind === 'OK' ? { kind: 'OK', value: undefined } : answer;
  }

  async findComment(accessToken: string, commentId: string, now: Date): Promise<LinearCall<LinearCommentRef | null>> {
    const answer = await this.call(accessToken, now, COMMENT_BY_ID_QUERY, { id: commentId }, commentByIdSchema);
    if (answer.kind !== 'OK') return answer;
    const [found] = answer.value.data.comments.nodes;
    return { kind: 'OK', value: found === undefined ? null : { id: found.id } };
  }

  async createComment(accessToken: string, input: LinearCommentInput, now: Date): Promise<LinearCall<LinearCommentRef>> {
    const { id, issueId, body, createAsUser } = input;
    const credited = createAsUser === undefined ? {} : { createAsUser };
    const answer = await this.call(accessToken, now, COMMENT_CREATE_MUTATION, { input: { id, issueId, body, ...credited, doNotSubscribeToIssue: true } }, commentCreateSchema);
    return answer.kind === 'OK' ? { kind: 'OK', value: { id: answer.value.data.commentCreate.comment.id } } : answer;
  }

  async findUser(accessToken: string, userId: string, now: Date): Promise<LinearCall<LinearUserRef | null>> {
    const answer = await this.call(accessToken, now, USER_BY_ID_QUERY, { id: userId }, userByIdSchema);
    if (answer.kind !== 'OK') return answer;
    const [user] = answer.value.data.users.nodes;
    return { kind: 'OK', value: user === undefined ? null : { id: user.id, email: user.email, app: user.app } };
  }

  async issueToRemove(accessToken: string, issueId: string, now: Date): Promise<LinearRemovalCall<LinearIssueToRemove | null>> {
    const answer = await this.removal(accessToken, now, ISSUE_TO_REMOVE_QUERY, { id: issueId }, issueToRemoveSchema);
    if (answer.kind !== 'OK') return answer;
    const [issue] = answer.value.data.issues.nodes;
    return { kind: 'OK', value: issue === undefined ? null : { title: issue.title, description: issue.description, trashed: issue.trashed === true } };
  }

  async commentsOf(accessToken: string, issueId: string, after: string | null, now: Date): Promise<LinearRemovalCall<{ readonly comments: readonly LinearIssueComment[]; readonly next: string | null }>> {
    const answer = await this.removal(accessToken, now, ISSUE_COMMENTS_QUERY, { id: issueId, first: COMMENTS_PAGE, after }, issueCommentsSchema);
    if (answer.kind !== 'OK') return answer;
    const { nodes, pageInfo } = answer.value.data.comments;
    return { kind: 'OK', value: { comments: nodes, next: pageInfo.hasNextPage ? pageInfo.endCursor : null } };
  }

  blankIssue(accessToken: string, issueId: string, title: string, now: Date): Promise<LinearRemovalCall<void>> {
    return this.done(this.removal(accessToken, now, ISSUE_BLANK_MUTATION, { id: issueId, input: { title, description: '' } }, issueBlankSchema));
  }

  deleteIssue(accessToken: string, issueId: string, now: Date): Promise<LinearRemovalCall<void>> {
    return this.done(this.removal(accessToken, now, ISSUE_DELETE_MUTATION, { id: issueId }, issueDeleteSchema));
  }

  rewriteComment(accessToken: string, commentId: string, body: string, now: Date): Promise<LinearRemovalCall<void>> {
    return this.done(this.removal(accessToken, now, COMMENT_REWRITE_MUTATION, { id: commentId, input: { body } }, commentRewriteSchema));
  }

  deleteComment(accessToken: string, commentId: string, now: Date): Promise<LinearRemovalCall<void>> {
    return this.done(this.removal(accessToken, now, COMMENT_DELETE_MUTATION, { id: commentId }, commentDeleteSchema));
  }

  private async done(call: Promise<LinearRemovalCall<unknown>>): Promise<LinearRemovalCall<void>> {
    const answer = await call;
    return answer.kind === 'OK' ? { kind: 'OK', value: undefined } : answer;
  }

  private async removal<S extends z.ZodType>(accessToken: string, now: Date, query: string, variables: Record<string, unknown>, schema: S): Promise<LinearRemovalCall<z.infer<S>>> {
    let forbidden = false;
    const answer = await this.call(accessToken, now, query, variables, schema, (body) => (forbidden = forbiddenSchema.safeParse(body).success));
    return forbidden ? { kind: 'FORBIDDEN' } : answer;
  }

  private async call<S extends z.ZodType>(accessToken: string, now: Date, query: string, variables: Record<string, unknown>, schema: S, read?: (body: unknown) => void): Promise<LinearCall<z.infer<S>>> {
    let response: Response;
    let body: unknown;
    try {
      response = await this.fetchImpl(this.config.endpoints.graphqlUrl, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ query, variables }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // The timeout signal also aborts a body still being read: that read failing is an unreadable body, not a missing answer.
      body = await response.json().catch(() => UNREADABLE);
    } catch {
      return { kind: 'UNAVAILABLE' };
    }
    read?.(body);
    const retryAt = retryAfterOf(response.headers.get('retry-after'), now);
    const waiting = retryAt === undefined ? {} : { retryAt };
    if (isRateLimited(response.status, body)) return { kind: 'RATE_LIMITED', ...waiting };
    if (response.status >= 500 || (response.status === 200 && body === UNREADABLE)) return { kind: 'UNAVAILABLE', ...waiting };
    if (response.status === 401 || response.status === 403 || isAuthenticationRefused(body)) return { kind: 'REJECTED' };
    const parsed = schema.safeParse(body);
    if (response.status !== 200 || !parsed.success || withErrorsSchema.safeParse(body).success) return { kind: 'UNEXPECTED' };
    return { kind: 'OK', value: parsed.data };
  }
}

const refOf = (issue: z.infer<typeof issueSchema>): LinearIssueRef => ({ id: issue.id, identifier: issue.identifier, url: issue.url });
