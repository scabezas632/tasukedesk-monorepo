/**
 * A fake of the Linear endpoints the integration uses (ADR-0124 §1, §6): the token endpoint (code exchange with PKCE, rotating refresh), the revocation
 * endpoint, and the GraphQL queries of the app actor and the workspace, and of its teams, a team's projects and a team's workflow states (paginated with
 * `first`/`after` and `pageInfo`, as Linear's connections are), and the issue mutations of ADR-0124 §2 (`issueCreate` with a client-chosen id, an issue by id,
 * `attachmentCreate` kept once per issue and URL) and the comments of ADR-0124 §4 (`commentCreate` with a client-chosen id, a comment by id), and what ADR-0191 §7
 * removes: the comments of an issue by page, with the replies of people, `commentUpdate`, `commentDelete` (a root takes its replies), `issueUpdate` of the text and
 * `issueDelete`. No real Linear endpoint is ever called by the tests. Node built-ins only.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeLinearOptions {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** A text field of a GraphQL input, empty when it is not text. */
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

const token = (prefix: string): string => `${prefix}_${randomBytes(12).toString('hex')}`;

export interface FakeLinearTeam {
  readonly id: string;
  readonly name: string;
  readonly key: string;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly states: ReadonlyArray<{ readonly id: string; readonly name: string; readonly type: string; readonly position: number }>;
}

/** The team of the default workspace: two projects and the four usual workflow states. */
export const FAKE_LINEAR_TEAM: FakeLinearTeam = {
  id: '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f01',
  name: 'Engineering',
  key: 'ENG',
  projects: [
    { id: '7a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c01', name: 'Platform' },
    { id: '7a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c02', name: 'Billing' },
  ],
  states: [
    { id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01', name: 'Todo', type: 'unstarted', position: 1 },
    { id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e02', name: 'In Progress', type: 'started', position: 2 },
    { id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03', name: 'Done', type: 'completed', position: 3 },
    { id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e04', name: 'Canceled', type: 'canceled', position: 4 },
  ],
};

const notFound = (): unknown => ({ data: null, errors: [{ message: 'Entity not found', extensions: { code: 'INVALID_INPUT' } }] });

/** Linear's largest page. */
const MAX_FIRST = 250;

/** An issue created in the fake, as `issueCreate` received it. */
export interface FakeLinearIssue {
  readonly id: string;
  readonly identifier: string;
  readonly url: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly title: string;
  readonly description: string;
  /** Deleted: in the trash for 30 days. */
  readonly trashed?: boolean;
}

/** A link attachment, one per issue and URL (`attachmentCreate` updates the one with the same URL). */
export interface FakeLinearAttachment {
  readonly issueId: string;
  readonly url: string;
  readonly title: string;
  readonly subtitle: string | undefined;
}

/** A comment created in the fake, as `commentCreate` received it. */
export interface FakeLinearComment {
  readonly id: string;
  readonly issueId: string;
  readonly body: string;
  readonly createAsUser: string | undefined;
  /** Of a reply: the comment it answers. */
  readonly parentId?: string;
}

/** A user of the workspace: `active` false for a suspended or disabled account, which Linear leaves out of `users` by default. */
export interface FakeLinearUser {
  readonly id: string;
  readonly email: string;
  readonly app: boolean;
  readonly active: boolean;
}

interface GraphqlRequest {
  readonly query?: string;
  readonly variables?: {
    readonly first?: number;
    readonly after?: string | null;
    readonly teamId?: string;
    readonly projectId?: string;
    readonly stateIds?: readonly string[];
    readonly id?: string;
    readonly input?: Record<string, unknown>;
  };
}

export class FakeLinear {
  private server: Server | undefined;
  private readonly codes = new Map<string, { challenge: string; redirectUri: string }>();
  private readonly accessTokens = new Set<string>();
  private readonly refreshTokens = new Set<string>();
  /** Every token revoked, in order. */
  readonly revoked: string[] = [];
  /** Every token the fake ever issued (to prove none reached an answer, a document or an event). */
  readonly issued: string[] = [];
  workspace = { id: '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f', name: 'Acme', urlKey: 'acme' };
  appActorId = '2b9d6a3e-7c41-4f0e-8d2a-1a2b3c4d5e6f';
  /** While set, the token endpoint answers this instead (an outage or a rate limit of Linear). */
  tokenOutage: { readonly status: number; readonly headers?: Record<string, string> } | undefined;
  /** While set, the GraphQL endpoint answers this body with a 200 (an answer the integration does not expect). */
  graphqlOverride: unknown;
  /** While set, the GraphQL endpoint answers this raw text with this status (a body that is no JSON). */
  graphqlRaw: { readonly status: number; readonly text: string } | undefined;
  /** While true, the GraphQL endpoint sends a 200's headers and half a body, then drops the connection (a read cut off after the headers). */
  graphqlCutOff = false;
  /** While set, the GraphQL endpoint answers this instead (an outage, or a rate limit: a 429 or Linear's `RATELIMITED` error). */
  graphqlOutage: { readonly status: number; readonly body?: unknown; readonly headers?: Record<string, string> } | undefined;
  /** The teams of the workspace, with their projects and workflow states. */
  teams: FakeLinearTeam[] = [FAKE_LINEAR_TEAM];
  /** Every GraphQL request, in order (its query and variables): to count pages. */
  readonly graphqlRequests: GraphqlRequest[] = [];
  /** The issues created, in order. */
  readonly issues: FakeLinearIssue[] = [];
  /** The link attachments, in order of creation. */
  readonly attachments: FakeLinearAttachment[] = [];
  /** While set, the next `issueCreate` creates the issue and then answers this status instead (Linear's answer lost on the way back). */
  loseNextIssueCreateAnswer: number | undefined;
  /** The state each issue was moved to (`issueUpdate`); an issue not in it is in its team's first state, as Linear puts a new issue in the team's default. */
  readonly issueStates = new Map<string, string>();
  /** Every `issueUpdate` of a state, in order. */
  readonly stateUpdates: Array<{ readonly issueId: string; readonly stateId: string }> = [];
  /** The users of the workspace. */
  users: FakeLinearUser[] = [];
  /** The comments created, in order. */
  readonly comments: FakeLinearComment[] = [];
  /** The most comments a page of an issue's holds: lowered to make many pages. */
  commentPage = MAX_FIRST;
  /** While set, the next `commentCreate` creates the comment and then answers this status instead (Linear's answer lost on the way back). */
  loseNextCommentCreateAnswer: number | undefined;

  /** The operations the app's grant does not allow. */
  readonly forbidden = new Set<string>();

  constructor(private readonly options: FakeLinearOptions) {}

  /** A person writes on an issue in Linear: a comment, or a reply to one. */
  write(issueId: string, body: string, parentId?: string): string {
    const id = randomUUID();
    this.comments.push({ id, issueId, body, createAsUser: undefined, ...(parentId === undefined ? {} : { parentId }) });
    return id;
  }

  async start(): Promise<string> {
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server === undefined ? resolve() : this.server.close(() => resolve())));
  }

  /** The person consents on Linear's screen: the browser goes back to the redirect URI with `code` and `state`. */
  consent(authorizationUrl: string): { readonly code: string; readonly state: string } {
    const url = new URL(authorizationUrl);
    const params = url.searchParams;
    if (params.get('client_id') !== this.options.clientId || params.get('actor') !== 'app' || params.get('code_challenge_method') !== 'S256' || params.get('response_type') !== 'code') {
      throw new Error('FakeLinear: an authorization URL Linear would refuse');
    }
    const code = token('code');
    this.codes.set(code, { challenge: params.get('code_challenge') ?? '', redirectUri: params.get('redirect_uri') ?? '' });
    return { code, state: params.get('state') ?? '' };
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await new Promise<string>((resolve) => {
      let data = '';
      request.on('data', (chunk: Buffer) => (data += chunk.toString('utf8')));
      request.on('end', () => resolve(data));
    });
    const path = new URL(request.url ?? '/', 'http://fake').pathname;
    if (request.method === 'POST' && path === '/oauth/token') {
      if (this.tokenOutage !== undefined) return this.json(response, this.tokenOutage.status, {}, this.tokenOutage.headers);
      return this.token(new URLSearchParams(body), response);
    }
    if (request.method === 'POST' && path === '/oauth/revoke') {
      this.revoked.push(new URLSearchParams(body).get('token') ?? '');
      return this.json(response, 200, {});
    }
    if (request.method === 'POST' && path === '/graphql') {
      const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (bearer === undefined || !this.accessTokens.has(bearer)) return this.json(response, 401, { errors: [{ message: 'Authentication required' }] });
      if (this.graphqlOutage !== undefined) return this.json(response, this.graphqlOutage.status, this.graphqlOutage.body ?? {}, this.graphqlOutage.headers);
      if (this.graphqlOverride !== undefined) return this.json(response, 200, this.graphqlOverride);
      if (this.graphqlRaw !== undefined) {
        response.writeHead(this.graphqlRaw.status, { 'content-type': 'application/json' });
        response.end(this.graphqlRaw.text);
        return;
      }
      if (this.graphqlCutOff) {
        response.writeHead(200, { 'content-type': 'application/json', 'content-length': '4096' });
        response.write('{"data":{"teams":');
        response.destroy();
        return;
      }
      const parsed = JSON.parse(body) as GraphqlRequest;
      const answer = this.graphql(parsed);
      if (/^\s*mutation\s+TasukeIssueCreate\b/.test(parsed.query ?? '') && this.loseNextIssueCreateAnswer !== undefined) {
        const status = this.loseNextIssueCreateAnswer;
        this.loseNextIssueCreateAnswer = undefined;
        return this.json(response, status, {});
      }
      if (/^\s*mutation\s+TasukeCommentCreate\b/.test(parsed.query ?? '') && this.loseNextCommentCreateAnswer !== undefined) {
        const status = this.loseNextCommentCreateAnswer;
        this.loseNextCommentCreateAnswer = undefined;
        return this.json(response, status, {});
      }
      return this.json(response, 200, answer);
    }
    return this.json(response, 404, {});
  }

  /** Revokes every access token issued so far, as an uninstalled app or a revoked grant would. */
  revokeAllAccessTokens(): void {
    this.accessTokens.clear();
  }

  /** Issues a valid access token, as a finished connection would hold (for tests that only read through GraphQL). */
  issueAccessToken(): string {
    return this.pair().access_token as string;
  }

  /** The queries the integration sends, told apart by their operation name; the `ById` ones apply the id filters Linear would. */
  private graphql(request: GraphqlRequest): unknown {
    this.graphqlRequests.push(request);
    const operation = /^\s*(?:query|mutation)\s+(\w+)/.exec(request.query ?? '')?.[1];
    const variables = request.variables ?? {};
    const team = this.teams.find((candidate) => candidate.id === variables.teamId);
    const teams = this.teams.map(({ id, name, key }) => ({ id, name, key }));
    if (this.forbidden.has(operation ?? '')) return { data: null, errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN', type: 'forbidden' } }] };
    switch (operation) {
      case 'TasukeTeams':
        return { data: { teams: this.page(teams, variables) } };
      case 'TasukeTeamById':
        return { data: { teams: this.page(teams.filter((candidate) => candidate.id === variables.teamId), variables) } };
      case 'TasukeTeamProjects':
        return { data: { projects: this.page(team?.projects ?? [], variables) } };
      case 'TasukeTeamProjectById':
        return { data: { projects: this.page((team?.projects ?? []).filter((project) => project.id === variables.projectId), variables) } };
      case 'TasukeTeamStates':
        return { data: { workflowStates: this.page(team?.states ?? [], variables) } };
      case 'TasukeTeamStatesById':
        return { data: { workflowStates: this.page((team?.states ?? []).filter((state) => (variables.stateIds ?? []).includes(state.id)), variables) } };
      case 'TasukeIssueById':
        return { data: { issues: { nodes: this.issues.filter((issue) => issue.id === variables.id).map(({ id, identifier, url }) => ({ id, identifier, url })) } } };
      case 'TasukeIssueCreate':
        return this.createIssue(variables.input ?? {});
      case 'TasukeIssueState':
        return { data: { issues: { nodes: this.issues.filter((issue) => issue.id === variables.id).map((issue) => ({ id: issue.id, state: { id: this.stateOf(issue) } })) } } };
      case 'TasukeIssueMove':
        return this.moveIssue(textOf(variables.id), variables.input ?? {});
      case 'TasukeAttachmentCreate':
        return this.createAttachment(variables.input ?? {});
      case 'TasukeCommentById':
        return { data: { comments: { nodes: this.comments.filter((candidate) => candidate.id === variables.id).map(({ id }) => ({ id })) } } };
      case 'TasukeCommentCreate':
        return this.createComment(variables.input ?? {});
      case 'TasukeIssueToRemove':
        return { data: { issues: { nodes: this.issues.filter((issue) => issue.id === variables.id).map(({ id, title, description, trashed }) => ({ id, title, description: description === '' ? null : description, trashed: trashed ?? null })) } } };
      case 'TasukeIssueComments': {
        const ofIssue = this.comments.filter((comment) => comment.issueId === variables.id).map(({ id, parentId, body }) => ({ id, parentId: parentId ?? null, body }));
        return { data: { comments: this.page(ofIssue, { ...variables, first: Math.min(variables.first ?? 50, this.commentPage) }) } };
      }
      case 'TasukeIssueBlank':
        return this.blankIssue(textOf(variables.id), variables.input ?? {});
      case 'TasukeIssueDelete':
        return this.changeIssue(textOf(variables.id), { trashed: true }, 'issueDelete');
      case 'TasukeCommentRewrite':
        return this.rewriteComment(textOf(variables.id), textOf(variables.input?.['body']));
      case 'TasukeCommentDelete':
        return this.deleteComment(textOf(variables.id));
      case 'TasukeUserById':
        return { data: { users: { nodes: this.users.filter((user) => user.active && user.id === variables.id).map(({ id, email, app }) => ({ id, email, app })) } } };
      default:
        return { data: { viewer: { id: this.appActorId }, organization: this.workspace } };
    }
  }

  /**
   * `issueCreate`: the issue in a team of the workspace, with the id given. ASSUMPTION (Linear does not document it): an id that is taken is refused with a
   * GraphQL error, as any invalid input is.
   */
  private createIssue(input: Record<string, unknown>): unknown {
    const id = typeof input['id'] === 'string' ? input['id'] : randomBytes(16).toString('hex');
    const team = this.teams.find((candidate) => candidate.id === input['teamId']);
    if (team === undefined || this.issues.some((issue) => issue.id === id)) return { data: null, errors: [{ message: 'Argument Validation Error', extensions: { code: 'INVALID_INPUT' } }] };
    const identifier = `${team.key}-${this.issues.filter((issue) => issue.teamId === team.id).length + 1}`;
    const issue: FakeLinearIssue = {
      id,
      identifier,
      url: `https://linear.app/${this.workspace.urlKey}/issue/${identifier}`,
      teamId: team.id,
      projectId: typeof input['projectId'] === 'string' ? input['projectId'] : null,
      title: textOf(input['title']),
      description: textOf(input['description']),
    };
    this.issues.push(issue);
    return { data: { issueCreate: { success: true, issue: { id: issue.id, identifier: issue.identifier, url: issue.url } } } };
  }

  /**
   * `commentCreate`: a comment on an issue of the fake, with the id given. ASSUMPTION (Linear does not document it): an id that is taken is refused with a
   * GraphQL error, as any invalid input is (the same assumption as `issueCreate`).
   */
  private createComment(input: Record<string, unknown>): unknown {
    const id = typeof input['id'] === 'string' ? input['id'] : randomBytes(16).toString('hex');
    const issueId = textOf(input['issueId']);
    if (!this.issues.some((issue) => issue.id === issueId) || this.comments.some((existing) => existing.id === id)) return { data: null, errors: [{ message: 'Argument Validation Error', extensions: { code: 'INVALID_INPUT' } }] };
    const comment: FakeLinearComment = { id, issueId, body: textOf(input['body']), createAsUser: typeof input['createAsUser'] === 'string' ? input['createAsUser'] : undefined };
    this.comments.push(comment);
    return { data: { commentCreate: { success: true, comment: { id } } } };
  }

  private blankIssue(issueId: string, input: Record<string, unknown>): unknown {
    const title = textOf(input['title']);
    // Linear refuses an empty title.
    if (title === '') return notFound();
    return this.changeIssue(issueId, { title, description: textOf(input['description']) }, 'issueUpdate');
  }

  private changeIssue(issueId: string, change: Partial<FakeLinearIssue>, mutation: string): unknown {
    const index = this.issues.findIndex((issue) => issue.id === issueId);
    const issue = this.issues[index];
    if (issue === undefined) return notFound();
    this.issues[index] = { ...issue, ...change };
    return { data: { [mutation]: { success: true } } };
  }

  private rewriteComment(id: string, body: string): unknown {
    const index = this.comments.findIndex((comment) => comment.id === id);
    const comment = this.comments[index];
    if (comment === undefined) return notFound();
    this.comments[index] = { ...comment, body };
    return { data: { commentUpdate: { success: true } } };
  }

  private deleteComment(id: string): unknown {
    if (!this.comments.some((comment) => comment.id === id)) return notFound();
    const kept = this.comments.filter((comment) => comment.id !== id && comment.parentId !== id);
    this.comments.splice(0, this.comments.length, ...kept);
    return { data: { commentDelete: { success: true } } };
  }

  /** The state an issue of the fake is in: the one it was moved to, else its team's first. */
  stateOf(issue: FakeLinearIssue): string | undefined {
    return this.issueStates.get(issue.id) ?? this.teams.find((team) => team.id === issue.teamId)?.states[0]?.id;
  }

  /** `issueUpdate` of the state: only to a state of the issue's own team, as Linear asks («UUID of a status in the issue's team»). */
  private moveIssue(issueId: string, input: Record<string, unknown>): unknown {
    const issue = this.issues.find((candidate) => candidate.id === issueId);
    const stateId = textOf(input['stateId']);
    const team = this.teams.find((candidate) => candidate.id === issue?.teamId);
    if (issue === undefined || !(team?.states ?? []).some((state) => state.id === stateId)) return { data: null, errors: [{ message: 'Argument Validation Error', extensions: { code: 'INVALID_INPUT' } }] };
    this.issueStates.set(issue.id, stateId);
    this.stateUpdates.push({ issueId: issue.id, stateId });
    return { data: { issueUpdate: { success: true } } };
  }

  /** `attachmentCreate`: a link on an issue, the one with the same URL updated rather than repeated. */
  private createAttachment(input: Record<string, unknown>): unknown {
    const issueId = textOf(input['issueId']);
    const url = textOf(input['url']);
    if (!this.issues.some((issue) => issue.id === issueId)) return { data: null, errors: [{ message: 'Entity not found', extensions: { code: 'INVALID_INPUT' } }] };
    const attachment: FakeLinearAttachment = { issueId, url, title: textOf(input['title']), subtitle: typeof input['subtitle'] === 'string' ? input['subtitle'] : undefined };
    const index = this.attachments.findIndex((existing) => existing.issueId === issueId && existing.url === url);
    if (index === -1) this.attachments.push(attachment);
    else this.attachments[index] = attachment;
    return { data: { attachmentCreate: { success: true, attachment: { id: `${issueId}:${url}` } } } };
  }

  /** A Linear connection page: `first` (at most 250) after the opaque cursor `after`. */
  private page<T>(items: readonly T[], variables: GraphqlRequest['variables']): { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } {
    const start = variables?.after === undefined || variables.after === null ? 0 : Number(Buffer.from(variables.after, 'base64url').toString('utf8'));
    const first = Math.min(variables?.first ?? 50, MAX_FIRST);
    const nodes = items.slice(start, start + first);
    const end = start + nodes.length;
    return { nodes, pageInfo: { hasNextPage: end < items.length, endCursor: nodes.length === 0 ? null : Buffer.from(String(end), 'utf8').toString('base64url') } };
  }

  private token(form: URLSearchParams, response: ServerResponse): void {
    if (form.get('client_id') !== this.options.clientId || form.get('client_secret') !== this.options.clientSecret) return this.json(response, 401, { error: 'invalid_client' });
    if (form.get('grant_type') === 'authorization_code') {
      const issued = this.codes.get(form.get('code') ?? '');
      this.codes.delete(form.get('code') ?? '');
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (issued === undefined || issued.challenge !== challenge || issued.redirectUri !== form.get('redirect_uri')) return this.json(response, 400, { error: 'invalid_grant' });
      return this.json(response, 200, this.pair());
    }
    if (form.get('grant_type') === 'refresh_token') {
      const refresh = form.get('refresh_token') ?? '';
      if (!this.refreshTokens.delete(refresh)) return this.json(response, 400, { error: 'invalid_grant' });
      return this.json(response, 200, this.pair());
    }
    return this.json(response, 400, { error: 'unsupported_grant_type' });
  }

  private pair(): Record<string, unknown> {
    const access = token('lin_oauth');
    const refresh = token('lin_refresh');
    this.accessTokens.add(access);
    this.refreshTokens.add(refresh);
    this.issued.push(access, refresh);
    return { access_token: access, token_type: 'Bearer', expires_in: 86_399, scope: ['read', 'write', 'issues:create', 'comments:create'], refresh_token: refresh };
  }

  private json(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  }
}
