import type { LinearIssueStates } from '../../src/linear/application/ports/linear-issue-states.js';
import type { LinearTicketStatus, LinearTicketStatusReader } from '../../src/linear/application/ports/linear-ticket-statuses.js';
import { createHash } from 'node:crypto';
import type { LinearAccess, LinearAccessError, LinearAccessTokens } from '../../src/linear/application/linear-access-tokens.js';
import type { LinearDirectory, LinearLookup, LinearProject, LinearTeam, LinearWorkflowState } from '../../src/linear/application/ports/linear-directory.js';
import type { LinearCall, LinearIssueInput, LinearIssueRef, LinearIssues, LinearLinkInput } from '../../src/linear/application/ports/linear-issues.js';
import type { LinearProductCatalog } from '../../src/linear/application/ports/linear-product-catalog.js';
import type { LinearCommentInput, LinearCommentRef, LinearComments } from '../../src/linear/application/ports/linear-comments.js';
import type { LinearMessageSource, LinearPanelLinks, LinearTicketContent, LinearTicketMessage, LinearTicketSource } from '../../src/linear/application/ports/linear-ticket-source.js';
import type { LinearConnectionAttempt, LinearConnectionAttemptStore, LinearConnectionSecrets } from '../../src/linear/application/ports/linear-connection-attempts.js';
import type { LinearWebhookEvent } from '../../src/linear/application/linear-webhook-events.js';
import type { LinearWebhookDeliveries, LinearWebhookDeliveryRecord } from '../../src/linear/application/ports/linear-webhook-deliveries.js';
import type { LinearWorkspaceRecording, LinearWorkspaceTenants } from '../../src/linear/application/ports/linear-workspace-tenants.js';
import type { LinearAuthorizer, LinearCodeExchange, LinearTokenRefresh, LinearWorkspaceRead } from '../../src/linear/application/ports/linear-oauth.js';
import { LINEAR_COMMENT_LINK_AGGREGATE, LinearCommentLink } from '../../src/linear/domain/linear-comment-link.js';
import type { LinearCommentLinkSnapshot } from '../../src/linear/domain/linear-comment-link.js';
import type { LinearCommentLinkRepository } from '../../src/linear/domain/linear-comment-link.repository.js';
import { LINEAR_CONNECTION_AGGREGATE, LinearConnection } from '../../src/linear/domain/linear-connection.js';
import type { LinearConnectionSnapshot } from '../../src/linear/domain/linear-connection.js';
import type { LinearConnectionRepository } from '../../src/linear/domain/linear-connection.repository.js';
import { isLinearId } from '../../src/linear/domain/linear-ids.js';
import { LINEAR_PRODUCT_LINK_AGGREGATE, LinearProductLink } from '../../src/linear/domain/linear-product-link.js';
import type { LinearProductLinkSnapshot } from '../../src/linear/domain/linear-product-link.js';
import type { LinearProductLinkRepository } from '../../src/linear/domain/linear-product-link.repository.js';
import { LINEAR_TICKET_ISSUE_AGGREGATE, LinearTicketIssue } from '../../src/linear/domain/linear-ticket-issue.js';
import type { LinearTicketIssueSnapshot } from '../../src/linear/domain/linear-ticket-issue.js';
import type { LinearTicketIssueRepository } from '../../src/linear/domain/linear-ticket-issue.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';
import { testTenants } from '../support/tenant.js';
import { LINEAR_COMMENT_REFUSAL_AGGREGATE, LinearCommentRefusal } from '../../src/linear/domain/linear-comment-refusal.js';
import type { LinearCommentRefusalSnapshot } from '../../src/linear/domain/linear-comment-refusal.js';
import type { LinearCommentRefusalRepository } from '../../src/linear/domain/linear-comment-refusal.repository.js';
import type { LinearUserRef, LinearUsers } from '../../src/linear/application/ports/linear-users.js';
import type { LinearIssueStateChangeRecord, LinearIssueStateChanges } from '../../src/linear/application/ports/linear-issue-state-changes.js';
import type { LinearRefusalNote, LinearTicketTransition, LinearTicketTransitions, LinearTransitionRefusal } from '../../src/linear/application/ports/linear-ticket-transitions.js';
import type { LinearAgentActor, LinearAgentDirectory, LinearTicketWrite, LinearTicketWriter, LinearWriteRefusal } from '../../src/linear/application/ports/linear-ticket-writer.js';

/** Same contract as the Mongo repository: one connection per organization, written and deleted conditionally on its version. */
export class InMemoryLinearConnectionRepository implements LinearConnectionRepository {
  private readonly rows = new TenantRows<LinearConnectionSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Runs before the next write, once: a test plays a concurrent writer that wins the race. */
  beforeNextWrite: (() => void) | undefined;

  find(): Promise<Option<LinearConnection>> {
    const row = this.rows.values()[0];
    return Promise.resolve(row === undefined ? None : Some(LinearConnection.fromSnapshot(row)));
  }

  save(connection: LinearConnection): Promise<Result<void, ConcurrencyError>> {
    this.raceOnce();
    const snapshot = connection.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().length > 0;
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError(LINEAR_CONNECTION_AGGREGATE, snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...connection.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  delete(connection: LinearConnection): Promise<Result<void, ConcurrencyError>> {
    this.raceOnce();
    const stored = this.rows.get(connection.id);
    if (stored === undefined || stored.version !== connection.version) return Promise.resolve(Err(new ConcurrencyError(LINEAR_CONNECTION_AGGREGATE, connection.id)));
    this.rows.delete(connection.id);
    this.outbox.push(...connection.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** The stored connection of the current organization, as it is (for tests). */
  stored(): LinearConnectionSnapshot | undefined {
    return this.rows.values()[0];
  }

  /** Writes a row as it is, bypassing the version check (a concurrent writer of a test). */
  overwrite(snapshot: LinearConnectionSnapshot): void {
    this.rows.set(snapshot.id, snapshot);
  }

  private raceOnce(): void {
    const race = this.beforeNextWrite;
    this.beforeNextWrite = undefined;
    race?.();
  }
}

/** Same contract as the Mongo repository: one link per product, written and deleted conditionally on its version. */
export class InMemoryLinearProductLinkRepository implements LinearProductLinkRepository {
  private readonly rows = new TenantRows<LinearProductLinkSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Runs before the next write, once: a test plays a concurrent writer that wins the race. */
  beforeNextWrite: (() => void) | undefined;

  list(): Promise<readonly LinearProductLink[]> {
    return Promise.resolve(this.rows.values().map((row) => LinearProductLink.fromSnapshot(row)));
  }

  findByProduct(productId: string): Promise<Option<LinearProductLink>> {
    // As the Mongo repository: the canonical id, and no link for a value that is no id.
    const id = canonicalUuid(productId);
    const row = id === undefined ? undefined : this.rows.values().find((candidate) => candidate.productId === id);
    return Promise.resolve(row === undefined ? None : Some(LinearProductLink.fromSnapshot(row)));
  }

  save(link: LinearProductLink): Promise<Result<void, ConcurrencyError>> {
    const race = this.beforeNextWrite;
    this.beforeNextWrite = undefined;
    race?.();
    const snapshot = link.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().some((row) => row.productId === snapshot.productId);
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError(LINEAR_PRODUCT_LINK_AGGREGATE, snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...link.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  delete(link: LinearProductLink): Promise<Result<void, ConcurrencyError>> {
    if (!link.unlinking) return Promise.reject(new Error(`The Linear link ${link.id} is deleted without its unlinking event: call unlink() first`));
    // The same version source as `save`.
    const { version } = link.toSnapshot();
    const stored = this.rows.get(link.id);
    if (stored === undefined || stored.version !== version) return Promise.resolve(Err(new ConcurrencyError(LINEAR_PRODUCT_LINK_AGGREGATE, link.id)));
    this.rows.delete(link.id);
    this.outbox.push(...link.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Every stored link of the current organization, as it is (for tests). */
  stored(): LinearProductLinkSnapshot[] {
    return this.rows.values();
  }

  /** Writes a row as it is, bypassing the version check (a concurrent writer of a test). */
  overwrite(snapshot: LinearProductLinkSnapshot): void {
    this.rows.set(snapshot.id, snapshot);
  }
}

/** Same contract as the Mongo repository: one issue per ticket, written conditionally on its version. */
export class InMemoryLinearTicketIssueRepository implements LinearTicketIssueRepository {
  private readonly rows = new TenantRows<LinearTicketIssueSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Runs before the next write, once: a test plays a concurrent writer that wins the race. */
  beforeNextWrite: (() => void) | undefined;

  findByTicket(ticketId: string): Promise<Option<LinearTicketIssue>> {
    const id = canonicalUuid(ticketId);
    const row = id === undefined ? undefined : this.rows.values().find((candidate) => candidate.ticketId === id);
    return Promise.resolve(row === undefined ? None : Some(LinearTicketIssue.fromSnapshot(row)));
  }

  findByLinearIssue(linearIssueId: string): Promise<Option<LinearTicketIssue>> {
    const id = isLinearId(linearIssueId) ? linearIssueId.toLowerCase() : undefined;
    const row = id === undefined ? undefined : this.rows.values().find((candidate) => candidate.linearIssueId === id);
    return Promise.resolve(row === undefined ? None : Some(LinearTicketIssue.fromSnapshot(row)));
  }

  save(issue: LinearTicketIssue): Promise<Result<void, ConcurrencyError>> {
    const race = this.beforeNextWrite;
    this.beforeNextWrite = undefined;
    race?.();
    const snapshot = issue.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().some((row) => row.ticketId === snapshot.ticketId);
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError(LINEAR_TICKET_ISSUE_AGGREGATE, snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...issue.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Every stored issue of the current organization, as it is (for tests). */
  stored(): LinearTicketIssueSnapshot[] {
    return this.rows.values();
  }
}

/** Same contract as the Mongo repository: one comment per message and one message per comment, written conditionally on its version. */
export class InMemoryLinearCommentLinkRepository implements LinearCommentLinkRepository {
  private readonly rows = new TenantRows<LinearCommentLinkSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Runs before the next write, once, and is awaited: a test plays a concurrent writer that wins the race. */
  beforeNextWrite: (() => void | Promise<void>) | undefined;

  findByMessage(messageId: string): Promise<Option<LinearCommentLink>> {
    const id = canonicalUuid(messageId);
    return this.found(id === undefined ? undefined : this.rows.values().find((row) => row.messageId === id));
  }

  findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentLink>> {
    const id = isLinearId(linearCommentId) ? linearCommentId.toLowerCase() : undefined;
    return this.found(id === undefined ? undefined : this.rows.values().find((row) => row.linearCommentId === id));
  }

  async save(link: LinearCommentLink): Promise<Result<void, ConcurrencyError>> {
    const race = this.beforeNextWrite;
    this.beforeNextWrite = undefined;
    await race?.();
    const snapshot = link.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = this.rows.values().some((row) => row.id !== snapshot.id && (row.messageId === snapshot.messageId || row.linearCommentId === snapshot.linearCommentId));
    if (stale || second) return Err(new ConcurrencyError(LINEAR_COMMENT_LINK_AGGREGATE, snapshot.id));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...link.pullEvents());
    return Ok(undefined);
  }

  /** Every stored link of the current organization, as it is (for tests). */
  stored(): LinearCommentLinkSnapshot[] {
    return this.rows.values();
  }

  postedOfTicket(ticketId: string): Promise<readonly string[]> {
    return Promise.resolve(this.posted().filter((row) => row.ticketId === canonicalUuid(ticketId)).map((row) => row.linearCommentId));
  }

  ofMessages(messageIds: readonly string[]): Promise<ReadonlyArray<{ readonly ticketId: string; readonly linearIssueId: string; readonly linearCommentId: string }>> {
    const ids = new Set(messageIds.map((id) => canonicalUuid(id)));
    return Promise.resolve(this.posted().filter((row) => ids.has(row.messageId)).map(({ ticketId, linearIssueId, linearCommentId }) => ({ ticketId, linearIssueId, linearCommentId })));
  }

  forgetTicket(ticketId: string): Promise<void> {
    for (const row of this.rows.values()) if (row.ticketId === canonicalUuid(ticketId)) this.rows.delete(row.id);
    return Promise.resolve();
  }

  forgetComments(linearCommentIds: readonly string[]): Promise<void> {
    const ids = new Set(linearCommentIds.map((id) => id.toLowerCase()));
    for (const row of this.rows.values()) if (ids.has(row.linearCommentId)) this.rows.delete(row.id);
    return Promise.resolve();
  }

  private posted(): LinearCommentLinkSnapshot[] {
    return this.rows.values().filter((row) => row.origin === 'TASUKE');
  }

  private found(row: LinearCommentLinkSnapshot | undefined): Promise<Option<LinearCommentLink>> {
    return Promise.resolve(row === undefined ? None : Some(LinearCommentLink.fromSnapshot(row)));
  }
}

/** Same contract as the Mongo repository: one refusal per comment and per notice, written conditionally on its version. */
export class InMemoryLinearCommentRefusalRepository implements LinearCommentRefusalRepository {
  private readonly rows = new TenantRows<LinearCommentRefusalSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Runs before the next write, once, and is awaited: a test plays a concurrent writer that wins the race. */
  beforeNextWrite: (() => void | Promise<void>) | undefined;

  findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentRefusal>> {
    return Promise.resolve(this.findOneBy('linearCommentId', linearCommentId));
  }

  findByNotice(noticeCommentId: string): Promise<Option<LinearCommentRefusal>> {
    return Promise.resolve(this.findOneBy('noticeCommentId', noticeCommentId));
  }

  private findOneBy(field: 'linearCommentId' | 'noticeCommentId', value: string): Option<LinearCommentRefusal> {
    const id = isLinearId(value) ? value.toLowerCase() : undefined;
    const row = id === undefined ? undefined : this.rows.values().find((candidate) => candidate[field] === id);
    return row === undefined ? None : Some(LinearCommentRefusal.fromSnapshot(row));
  }

  async save(refusal: LinearCommentRefusal): Promise<Result<void, ConcurrencyError>> {
    const race = this.beforeNextWrite;
    this.beforeNextWrite = undefined;
    await race?.();
    const snapshot = refusal.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = this.rows.values().some((row) => row.id !== snapshot.id && (row.linearCommentId === snapshot.linearCommentId || row.noticeCommentId === snapshot.noticeCommentId));
    if (stale || second) return Err(new ConcurrencyError(LINEAR_COMMENT_REFUSAL_AGGREGATE, snapshot.id));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...refusal.pullEvents());
    return Ok(undefined);
  }

  noticesOfTicket(ticketId: string): Promise<readonly string[]> {
    return Promise.resolve(this.rows.values().filter((row) => row.ticketId === canonicalUuid(ticketId)).map((row) => row.noticeCommentId));
  }

  forgetTicket(ticketId: string): Promise<void> {
    for (const row of this.rows.values()) if (row.ticketId === canonicalUuid(ticketId)) this.rows.delete(row.id);
    return Promise.resolve();
  }

  /** Every stored refusal of the current organization, as it is (for tests). */
  stored(): LinearCommentRefusalSnapshot[] {
    return this.rows.values();
  }
}

/** Same contract as the Mongo store: atomic, single-use, bound to the agent, expiring. */
export class InMemoryLinearConnectionAttemptStore implements LinearConnectionAttemptStore {
  private readonly rows = new TenantRows<{ attempt: LinearConnectionAttempt; consumed: boolean }>();

  /** Like Mongo's duplicate `_id`: a second save of one state is refused, so it never resets a consumed attempt. */
  save(attempt: LinearConnectionAttempt): Promise<void> {
    if (this.rows.get(attempt.stateHash) !== undefined) return Promise.reject(new Error('InMemoryLinearConnectionAttemptStore: an attempt of this state already exists'));
    this.rows.set(attempt.stateHash, { attempt, consumed: false });
    return Promise.resolve();
  }

  consume(stateHash: string, agentId: string, now: Date): Promise<Option<LinearConnectionAttempt>> {
    const row = this.rows.get(stateHash);
    if (row === undefined || row.consumed || row.attempt.agentId !== agentId || row.attempt.expiresAt.getTime() <= now.getTime()) return Promise.resolve(None);
    row.consumed = true;
    return Promise.resolve(Some(row.attempt));
  }

  all(): LinearConnectionAttempt[] {
    return this.rows.values().map((row) => row.attempt);
  }
}

/** Predictable randomness: `random-1`, `random-2`... and readable challenges; digests are real SHA-256. */
export class FakeLinearSecrets implements LinearConnectionSecrets {
  private next = 0;

  random(): string {
    this.next += 1;
    return `random-${this.next}`;
  }

  challengeOf(verifier: string): string {
    return `challenge(${verifier})`;
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}

/** A Linear OAuth app that answers what the test says and remembers what it was asked (never a real call). */
export class FakeLinearAuthorizer implements LinearAuthorizer {
  configured = true;
  exchangeAnswer: LinearCodeExchange = { kind: 'OK', accessToken: 'access-1', refreshToken: 'refresh-1', expiresInSeconds: 86_399 };
  workspaceAnswer: LinearWorkspaceRead = { kind: 'OK', appActorId: 'app-user-1', workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' } };
  /** The answers of the next refreshes, in order; the last one repeats. */
  refreshAnswers: LinearTokenRefresh[] = [{ kind: 'OK', accessToken: 'access-2', refreshToken: 'refresh-2', expiresInSeconds: 86_399 }];
  revokeAnswer = true;
  readonly exchanges: Array<{ code: string; codeVerifier: string }> = [];
  readonly refreshes: string[] = [];
  readonly revoked: Array<{ token: string; hint: string }> = [];
  readonly workspaceReads: string[] = [];

  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string }): string {
    return `https://linear.example/oauth/authorize?state=${input.state}&code_challenge=${input.codeChallenge}`;
  }

  exchange(input: { readonly code: string; readonly codeVerifier: string }): Promise<LinearCodeExchange> {
    this.exchanges.push({ ...input });
    return Promise.resolve(this.exchangeAnswer);
  }

  refresh(refreshToken: string): Promise<LinearTokenRefresh> {
    this.refreshes.push(refreshToken);
    const answer = this.refreshAnswers.length > 1 ? this.refreshAnswers.shift() : this.refreshAnswers[0];
    if (answer === undefined) throw new Error('FakeLinearAuthorizer: no refresh answer');
    return Promise.resolve(answer);
  }

  readWorkspace(accessToken: string): Promise<LinearWorkspaceRead> {
    this.workspaceReads.push(accessToken);
    return Promise.resolve(this.workspaceAnswer);
  }

  revoke(token: string, hint: 'access_token' | 'refresh_token'): Promise<boolean> {
    this.revoked.push({ token, hint });
    return Promise.resolve(this.revokeAnswer);
  }
}

/** The access tokens of the organization's connection, as the test says: a token of the workspace, or the error. */
export class FakeLinearAccessTokens implements LinearAccessTokens {
  answer: Result<LinearAccess, LinearAccessError> = Ok({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId: '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f' });
  readonly asked: TenantId[] = [];

  accessToken(tenantId: TenantId): Promise<Result<LinearAccess, LinearAccessError>> {
    this.asked.push(tenantId);
    return Promise.resolve(this.answer);
  }
}

/** A Linear workspace's teams, projects and workflow states as the test says, and which lookups were made with which token. */
export class FakeLinearDirectory implements LinearDirectory {
  teamsAnswer: LinearLookup<LinearTeam> = { kind: 'OK', items: [] };
  readonly projects = new Map<string, LinearLookup<LinearProject>>();
  readonly states = new Map<string, LinearLookup<LinearWorkflowState>>();
  readonly lookups: Array<{ kind: 'teams' | 'projects' | 'states' | 'findTeam' | 'findProject' | 'findStates'; accessToken: string; teamId?: string }> = [];
  /** What the workspace has, whatever the lists answer: the lookups by id find in it while a list is `TOO_MANY`. */
  private readonly rows = { teams: [] as LinearTeam[], projects: new Map<string, readonly LinearProject[]>(), states: new Map<string, readonly LinearWorkflowState[]>() };

  /** The workspace has these teams, each with its projects and states. */
  withTeams(teams: ReadonlyArray<LinearTeam & { readonly projects?: readonly LinearProject[]; readonly states?: readonly LinearWorkflowState[] }>): this {
    this.rows.teams = teams.map(({ id, name, key }) => ({ id, name, key }));
    this.teamsAnswer = { kind: 'OK', items: this.rows.teams };
    this.projects.clear();
    this.states.clear();
    this.rows.projects.clear();
    this.rows.states.clear();
    for (const team of teams) {
      this.rows.projects.set(team.id, team.projects ?? []);
      this.rows.states.set(team.id, team.states ?? []);
      this.projects.set(team.id, { kind: 'OK', items: team.projects ?? [] });
      this.states.set(team.id, { kind: 'OK', items: team.states ?? [] });
    }
    return this;
  }

  teams(accessToken: string): Promise<LinearLookup<LinearTeam>> {
    this.lookups.push({ kind: 'teams', accessToken });
    return Promise.resolve(this.teamsAnswer);
  }

  projectsOf(accessToken: string, teamId: string): Promise<LinearLookup<LinearProject>> {
    this.lookups.push({ kind: 'projects', accessToken, teamId });
    return Promise.resolve(this.projects.get(teamId) ?? { kind: 'OK', items: [] });
  }

  statesOf(accessToken: string, teamId: string): Promise<LinearLookup<LinearWorkflowState>> {
    this.lookups.push({ kind: 'states', accessToken, teamId });
    return Promise.resolve(this.states.get(teamId) ?? { kind: 'OK', items: [] });
  }

  /**
   * The lookups by id fail as the list of the same rows fails (Linear unavailable, a refused token), and otherwise find in what the workspace has, as
   * Linear's id filters would, also while the list is too long to read.
   */
  findTeam(accessToken: string, teamId: string): Promise<LinearLookup<LinearTeam>> {
    this.lookups.push({ kind: 'findTeam', accessToken, teamId });
    return Promise.resolve(found(this.teamsAnswer, this.rows.teams, (team) => team.id === teamId));
  }

  findProject(accessToken: string, teamId: string, projectId: string): Promise<LinearLookup<LinearProject>> {
    this.lookups.push({ kind: 'findProject', accessToken, teamId });
    return Promise.resolve(found(this.projects.get(teamId), this.rows.projects.get(teamId) ?? [], (project) => project.id === projectId));
  }

  findStates(accessToken: string, teamId: string, stateIds: readonly string[]): Promise<LinearLookup<LinearWorkflowState>> {
    this.lookups.push({ kind: 'findStates', accessToken, teamId });
    return Promise.resolve(found(this.states.get(teamId), this.rows.states.get(teamId) ?? [], (state) => stateIds.includes(state.id)));
  }
}

const found = <T>(list: LinearLookup<T> | undefined, rows: readonly T[], keep: (item: T) => boolean): LinearLookup<T> =>
  list === undefined || list.kind === 'OK' || list.kind === 'TOO_MANY' ? { kind: 'OK', items: rows.filter(keep) } : list;

/** The products of the organization and their active statuses, as the test says. */
export class FakeLinearProductCatalog implements LinearProductCatalog {
  readonly products = new Map<string, string[]>();

  /** The product exists with these active statuses. */
  withProduct(productId: string, statusIds: string[]): this {
    this.products.set(productId, statusIds);
    return this;
  }

  productExists(productId: string): Promise<boolean> {
    return Promise.resolve(this.products.has(productId));
  }

  activeStatusIdsOf(productId: string): Promise<readonly string[]> {
    return Promise.resolve(this.products.get(productId) ?? []);
  }
}

/** Linear's issues as the test says: created with the id given (a taken id refused), found by id, links kept once per issue and URL. */
export class FakeLinearIssues implements LinearIssues {
  readonly issues: Array<LinearIssueInput & LinearIssueRef> = [];
  readonly links: LinearLinkInput[] = [];
  /** Every call, in order: `find`, `create`, `link`. */
  readonly calls: Array<'find' | 'create' | 'link'> = [];
  /** Answers given instead of the fake's own, once each, in order. */
  readonly forced: { find: Array<LinearCall<LinearIssueRef | null>>; create: Array<LinearCall<LinearIssueRef>>; link: Array<LinearCall<void>> } = { find: [], create: [], link: [] };
  /** While true, the next create makes the issue and answers `UNAVAILABLE` (Linear's answer lost on the way back). */
  loseNextCreateAnswer = false;

  findIssue(_accessToken: string, issueId: string): Promise<LinearCall<LinearIssueRef | null>> {
    this.calls.push('find');
    const forced = this.forced.find.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const issue = this.issues.find((candidate) => candidate.id === issueId);
    return Promise.resolve({ kind: 'OK', value: issue === undefined ? null : { id: issue.id, identifier: issue.identifier, url: issue.url } });
  }

  createIssue(_accessToken: string, input: LinearIssueInput): Promise<LinearCall<LinearIssueRef>> {
    this.calls.push('create');
    const forced = this.forced.create.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    if (this.issues.some((issue) => issue.id === input.id)) return Promise.resolve({ kind: 'UNEXPECTED' });
    const identifier = `ENG-${this.issues.length + 1}`;
    const ref = { id: input.id, identifier, url: `https://linear.app/acme/issue/${identifier}` };
    this.issues.push({ ...input, ...ref });
    if (this.loseNextCreateAnswer) {
      this.loseNextCreateAnswer = false;
      return Promise.resolve({ kind: 'UNAVAILABLE' });
    }
    return Promise.resolve({ kind: 'OK', value: ref });
  }

  linkUrl(_accessToken: string, input: LinearLinkInput): Promise<LinearCall<void>> {
    this.calls.push('link');
    const forced = this.forced.link.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const index = this.links.findIndex((link) => link.issueId === input.issueId && link.url === input.url);
    if (index === -1) this.links.push({ ...input });
    else this.links[index] = { ...input };
    return Promise.resolve({ kind: 'OK', value: undefined });
  }
}

/** Linear's comments as the test says: created with the id given (a taken id refused), found by id. */
export class FakeLinearComments implements LinearComments {
  readonly comments: LinearCommentInput[] = [];
  /** Every call, in order: `find`, `create`. */
  readonly calls: Array<'find' | 'create'> = [];
  /** Answers given instead of the fake's own, once each, in order. */
  readonly forced: { find: Array<LinearCall<LinearCommentRef | null>>; create: Array<LinearCall<LinearCommentRef>> } = { find: [], create: [] };
  /** While true, the next create posts the comment and answers `UNAVAILABLE` (Linear's answer lost on the way back). */
  loseNextCreateAnswer = false;

  findComment(_accessToken: string, commentId: string): Promise<LinearCall<LinearCommentRef | null>> {
    this.calls.push('find');
    const forced = this.forced.find.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    return Promise.resolve({ kind: 'OK', value: this.comments.some((comment) => comment.id === commentId) ? { id: commentId } : null });
  }

  createComment(_accessToken: string, input: LinearCommentInput): Promise<LinearCall<LinearCommentRef>> {
    this.calls.push('create');
    const forced = this.forced.create.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    if (this.comments.some((comment) => comment.id === input.id)) return Promise.resolve({ kind: 'UNEXPECTED' });
    this.comments.push({ ...input });
    if (this.loseNextCreateAnswer) {
      this.loseNextCreateAnswer = false;
      return Promise.resolve({ kind: 'UNAVAILABLE' });
    }
    return Promise.resolve({ kind: 'OK', value: { id: input.id } });
  }
}

/** The messages the Linear context reads, as the test says; the redaction replaces `redacted` addresses. */
export class FakeLinearMessageSource implements LinearMessageSource {
  private readonly messages = new Map<string, LinearTicketMessage>();

  with(message: Omit<LinearTicketMessage, 'redact'> & { readonly redacted?: readonly string[] }): this {
    const { redacted = [], ...rest } = message;
    this.messages.set(rest.messageId, { ...rest, redact: (text) => redacted.reduce((out, address) => out.replaceAll(address, '[correo]'), text) });
    return this;
  }

  messageOf(ticketId: string, messageId: string): Promise<Option<LinearTicketMessage>> {
    const message = this.messages.get(messageId);
    return Promise.resolve(message === undefined || message.ticketId !== ticketId ? None : Some(message));
  }
}

/** The tickets the Linear context reads, as the test says; the redaction replaces `redacted` addresses. */
export class FakeLinearTicketSource implements LinearTicketSource {
  private readonly contents = new Map<string, LinearTicketContent>();

  with(content: Omit<LinearTicketContent, 'redact'> & { readonly redacted?: readonly string[] }): this {
    const { redacted = [], ...rest } = content;
    this.contents.set(rest.ticketId, { ...rest, redact: (text) => redacted.reduce((out, address) => out.replaceAll(address, '[correo]'), text) });
    return this;
  }

  contentOf(ticketId: string): Promise<Option<LinearTicketContent>> {
    const content = this.contents.get(ticketId);
    return Promise.resolve(content === undefined ? None : Some(content));
  }
}

/** The panel at `base` (none when `undefined`): `/inbox/<ticket>?product=<product>`. */
export class FakeLinearPanelLinks implements LinearPanelLinks {
  constructor(public base: string | undefined = 'https://desk.example.com') {}

  ticketUrl(_tenantId: TenantId, ticketId: string, productId: string): Promise<string | undefined> {
    return Promise.resolve(this.base === undefined ? undefined : `${this.base}/inbox/${ticketId}?product=${productId}`);
  }
}

/** Same contract as the Mongo lookup: which organization each Linear workspace is connected to, asked from any tenant, written in the tenant of the context. */
export class InMemoryLinearWorkspaceTenants implements LinearWorkspaceTenants {
  readonly owners = new Map<string, TenantId>();

  tenantOf(workspaceId: string): Promise<Option<TenantId>> {
    const owner = this.owners.get(workspaceId);
    return Promise.resolve(owner === undefined ? None : Some(owner));
  }

  record(workspaceId: string): Promise<LinearWorkspaceRecording> {
    const tenant = testTenants.current();
    const owner = this.owners.get(workspaceId);
    if (owner !== undefined && owner !== tenant) return Promise.resolve('TAKEN');
    this.owners.set(workspaceId, tenant);
    return Promise.resolve('RECORDED');
  }

  forget(workspaceId: string): Promise<void> {
    if (this.owners.get(workspaceId) === testTenants.current()) this.owners.delete(workspaceId);
    return Promise.resolve();
  }
}

/** Same contract as the Mongo inbox of Linear's webhooks: one record per organization and delivery; a second record of one throws, as the unique index does. */
export class InMemoryLinearWebhookDeliveries implements LinearWebhookDeliveries {
  /** Keyed by organization and delivery, as the unique index is: two organizations may receive the same delivery id. */
  private readonly rows = new Map<string, LinearWebhookDeliveryRecord>();

  find(deliveryId: string): Promise<Option<LinearWebhookDeliveryRecord>> {
    const row = this.rows.get(this.keyOf(deliveryId));
    return Promise.resolve(row === undefined ? None : Some({ ...row }));
  }

  record(delivery: { readonly deliveryId: string; readonly workspaceId: string; readonly receivedAt: Date; readonly event: LinearWebhookEvent }): Promise<void> {
    const key = this.keyOf(delivery.deliveryId);
    if (this.rows.has(key)) return Promise.reject(new Error('E11000 duplicate key: linear_webhook_deliveries'));
    this.rows.set(key, { ...delivery });
    return Promise.resolve();
  }

  markProcessed(deliveryId: string): Promise<void> {
    const key = this.keyOf(deliveryId);
    const row = this.rows.get(key);
    if (row !== undefined) this.rows.set(key, { ...row, event: null });
    return Promise.resolve();
  }

  /** Every delivery of the organization of the context (for tests). */
  all(): LinearWebhookDeliveryRecord[] {
    const prefix = `${testTenants.current()}:`;
    return [...this.rows].filter(([key]) => key.startsWith(prefix)).map(([, row]) => row);
  }

  private keyOf(deliveryId: string): string {
    return `${testTenants.current()}:${deliveryId}`;
  }
}

/** The users of the workspace as the test says, by id; every call counted. */
export class FakeLinearUsers implements LinearUsers {
  readonly users = new Map<string, LinearUserRef>();
  calls = 0;
  /** An answer given instead of the fake's own, once. */
  forced: LinearCall<LinearUserRef | null> | undefined;

  findUser(_accessToken: string, userId: string): Promise<LinearCall<LinearUserRef | null>> {
    this.calls += 1;
    const forced = this.forced;
    this.forced = undefined;
    return Promise.resolve(forced ?? { kind: 'OK', value: this.users.get(userId) ?? null });
  }
}

/** The active agents of the organization by e-mail, as the test says (lower case, as the identity context normalizes it). */
export class FakeLinearAgentDirectory implements LinearAgentDirectory {
  private readonly agents = new Map<string, LinearAgentActor>();
  readonly asked: string[] = [];

  with(email: string, actor: LinearAgentActor): this {
    this.agents.set(email.trim().toLowerCase(), actor);
    return this;
  }

  activeAgentByEmail(email: string): Promise<Option<LinearAgentActor>> {
    this.asked.push(email);
    const actor = this.agents.get(email.trim().toLowerCase());
    return Promise.resolve(actor === undefined ? None : Some(actor));
  }
}

/** The ticketing use cases as the test says: each write answered in order (a refusal, or a new message id), and recorded only when taken. */
export class FakeLinearTicketWriter implements LinearTicketWriter {
  readonly notes: LinearTicketWrite[] = [];
  readonly replies: LinearTicketWrite[] = [];
  /** Refusals answered instead of taking the write, once each, in order. */
  readonly refuse: { note: LinearWriteRefusal[]; reply: LinearWriteRefusal[] } = { note: [], reply: [] };
  private next = 0;

  addInternalNote(write: LinearTicketWrite): Promise<Result<{ readonly messageId: string }, LinearWriteRefusal>> {
    return this.take(write, this.notes, this.refuse.note.shift());
  }

  replyToCustomer(write: LinearTicketWrite): Promise<Result<{ readonly messageId: string }, LinearWriteRefusal>> {
    return this.take(write, this.replies, this.refuse.reply.shift());
  }

  private take(write: LinearTicketWrite, into: LinearTicketWrite[], refusal: LinearWriteRefusal | undefined): Promise<Result<{ readonly messageId: string }, LinearWriteRefusal>> {
    if (refusal !== undefined) return Promise.resolve(Err(refusal));
    into.push(write);
    this.next += 1;
    return Promise.resolve(Ok({ messageId: `00000000-0000-7000-8000-${String(this.next).padStart(12, '0')}` }));
  }
}

/** The tickets' place in their workflow as the test says (ADR-0124 §6). */
export class FakeLinearTicketStatuses implements LinearTicketStatusReader {
  readonly tickets = new Map<string, LinearTicketStatus>();

  with(status: LinearTicketStatus): this {
    this.tickets.set(status.ticketId, status);
    return this;
  }

  statusOf(ticketId: string): Promise<Option<LinearTicketStatus>> {
    const found = this.tickets.get(ticketId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** The issues' workflow states as the test says, the moves asked of it in order, and answers forced once each (ADR-0124 §6). */
export class FakeLinearIssueStates implements LinearIssueStates {
  readonly states = new Map<string, string>();
  readonly moves: Array<{ readonly issueId: string; readonly stateId: string }> = [];
  readonly calls: Array<'state' | 'move'> = [];
  readonly forced: { state: Array<LinearCall<{ readonly stateId: string } | null>>; move: Array<LinearCall<void>> } = { state: [], move: [] };

  stateOf(_accessToken: string, issueId: string): Promise<LinearCall<{ readonly stateId: string } | null>> {
    this.calls.push('state');
    const forced = this.forced.state.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    const stateId = this.states.get(issueId);
    return Promise.resolve({ kind: 'OK', value: stateId === undefined ? null : { stateId } });
  }

  moveIssue(_accessToken: string, issueId: string, stateId: string): Promise<LinearCall<void>> {
    this.calls.push('move');
    const forced = this.forced.move.shift();
    if (forced !== undefined) return Promise.resolve(forced);
    this.states.set(issueId, stateId);
    this.moves.push({ issueId, stateId });
    return Promise.resolve({ kind: 'OK', value: undefined });
  }
}


/** Same contract as the Mongo store: one record per organization and key; a second one is a conflict. */
export class InMemoryLinearIssueStateChanges implements LinearIssueStateChanges {
  private readonly rows = new Map<string, LinearIssueStateChangeRecord>();

  find(key: string): Promise<Option<LinearIssueStateChangeRecord>> {
    const row = this.rows.get(this.keyOf(key));
    return Promise.resolve(row === undefined ? None : Some({ ...row }));
  }

  record(change: LinearIssueStateChangeRecord): Promise<Result<void, ConcurrencyError>> {
    const key = this.keyOf(change.key);
    if (this.rows.has(key)) return Promise.resolve(Err(new ConcurrencyError('LinearIssueStateChange', change.key)));
    this.rows.set(key, { ...change });
    return Promise.resolve(Ok(undefined));
  }

  /** Every record of the organization of the context (for tests). */
  all(): LinearIssueStateChangeRecord[] {
    const prefix = `${testTenants.current()}:`;
    return [...this.rows].filter(([key]) => key.startsWith(prefix)).map(([, row]) => row);
  }

  private keyOf(key: string): string {
    return `${testTenants.current()}:${key}`;
  }
}

/** The ticketing use cases of the status sync as the test says: each call recorded, refused in order when the test says so. */
export class FakeLinearTicketTransitions implements LinearTicketTransitions {
  readonly transitions: LinearTicketTransition[] = [];
  readonly notes: LinearRefusalNote[] = [];
  readonly refuse: { transition: LinearTransitionRefusal[]; note: Array<'NOT_ALLOWED' | 'CONFLICT'> } = { transition: [], note: [] };

  transition(command: LinearTicketTransition): Promise<Result<void, LinearTransitionRefusal>> {
    const refusal = this.refuse.transition.shift();
    if (refusal !== undefined) return Promise.resolve(Err(refusal));
    this.transitions.push(command);
    return Promise.resolve(Ok(undefined));
  }

  addRefusalNote(note: LinearRefusalNote): Promise<Result<void, 'NOT_ALLOWED' | 'CONFLICT'>> {
    const refusal = this.refuse.note.shift();
    if (refusal !== undefined) return Promise.resolve(Err(refusal));
    if (!this.notes.some((existing) => existing.noteId === note.noteId)) this.notes.push(note);
    return Promise.resolve(Ok(undefined));
  }
}
