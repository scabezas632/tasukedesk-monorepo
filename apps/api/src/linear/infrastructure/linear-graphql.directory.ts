import { z } from 'zod';
import type { LinearDirectory, LinearLookup, LinearProject, LinearTeam, LinearWorkflowState } from '../application/ports/linear-directory.js';
import { isRateLimited, retryAfterOf, unavailable } from './linear-oauth.client.js';
import type { LinearEndpoints } from './linear.config.js';

const TIMEOUT_MS = 10_000;
/** Rows asked per page (Linear's default is 50, its largest 250). */
const PAGE_SIZE = 100;
/** Pages read at most per lookup: a thousand teams, projects or states, far beyond a real team, and a bound on the requests one lookup spends. */
const MAX_PAGES = 10;

/*
 * Checked against Linear's schema (github.com/linear/linear, packages/sdk/src/schema.graphql, 2026-11-26): `Query.teams`, `Query.projects` and
 * `Query.workflowStates` take `first`, `after` and a `filter`, and answer a connection with `nodes` and `pageInfo { hasNextPage endCursor }`.
 * `ProjectFilter.accessibleTeams` is a `TeamCollectionFilter` (`some: TeamFilter`), `WorkflowStateFilter.team` a `TeamFilter`, whose `id` is an
 * `IDComparator` (`eq`). `Team { id name key }`, `Project { id name }`, `WorkflowState { id name type position }`. Archived rows are left out by default
 * (`includeArchived: false`). A filter on a team Linear does not know matches nothing, so it answers an empty page rather than an error.
 */
const PAGE_INFO = 'pageInfo { hasNextPage endCursor }';
const TEAMS_QUERY = `query TasukeTeams($first: Int!, $after: String) { teams(first: $first, after: $after) { nodes { id name key } ${PAGE_INFO} } }`;
const PROJECTS_QUERY = `query TasukeTeamProjects($teamId: ID!, $first: Int!, $after: String) { projects(first: $first, after: $after, filter: { accessibleTeams: { some: { id: { eq: $teamId } } } }) { nodes { id name } ${PAGE_INFO} } }`;
const STATES_QUERY = `query TasukeTeamStates($teamId: ID!, $first: Int!, $after: String) { workflowStates(first: $first, after: $after, filter: { team: { id: { eq: $teamId } } }) { nodes { id name type position } ${PAGE_INFO} } }`;

const nonEmpty = z.string().min(1);
const teamSchema = z.object({ id: nonEmpty, name: z.string(), key: z.string() });
const projectSchema = z.object({ id: nonEmpty, name: z.string() });
const stateSchema = z.object({ id: nonEmpty, name: z.string(), type: nonEmpty, position: z.number() });
const pageInfoSchema = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
const connectionOf = <T extends z.ZodType>(field: string, node: T) => z.object({ data: z.object({ [field]: z.object({ nodes: z.array(node), pageInfo: pageInfoSchema }) }) });

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfter: string | null;
}

/**
 * `LinearDirectory` over Linear's GraphQL API (ADR-0124 §1, §6), with the bearer access token of the organization's connection. Each lookup reads its
 * connection page by page through `pageInfo.endCursor`, up to `maxPages`. A 401/403 is `REJECTED` (the grant is gone); a 429 or a `RATELIMITED` error, a
 * 5xx, a timeout or no answer is `UNAVAILABLE` (with `Retry-After`); a GraphQL error or a shape it does not read is `UNEXPECTED`. Nothing is logged.
 */
export class LinearGraphqlDirectory implements LinearDirectory {
  private readonly pageSize: number;
  private readonly maxPages: number;

  constructor(
    private readonly config: { readonly endpoints: Pick<LinearEndpoints, 'graphqlUrl'> },
    private readonly fetchImpl: typeof fetch = fetch,
    options: { readonly pageSize?: number; readonly maxPages?: number } = {},
  ) {
    this.pageSize = options.pageSize ?? PAGE_SIZE;
    this.maxPages = options.maxPages ?? MAX_PAGES;
  }

  teams(accessToken: string, now: Date): Promise<LinearLookup<LinearTeam>> {
    return this.all(accessToken, now, TEAMS_QUERY, {}, connectionOf('teams', teamSchema), (data) => data.teams);
  }

  projectsOf(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearProject>> {
    return this.all(accessToken, now, PROJECTS_QUERY, { teamId }, connectionOf('projects', projectSchema), (data) => data.projects);
  }

  statesOf(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearWorkflowState>> {
    return this.all(accessToken, now, STATES_QUERY, { teamId }, connectionOf('workflowStates', stateSchema), (data) => data.workflowStates);
  }

  private async all<T, S extends z.ZodType<{ data: Record<string, unknown> }>>(
    accessToken: string,
    now: Date,
    query: string,
    variables: Record<string, string>,
    schema: S,
    connectionIn: (data: z.infer<S>['data']) => unknown,
  ): Promise<LinearLookup<T>> {
    const items: T[] = [];
    let after: string | null = null;
    for (let page = 0; page < this.maxPages; page += 1) {
      const answer = await this.send(accessToken, JSON.stringify({ query, variables: { ...variables, first: this.pageSize, after } }));
      if (answer === undefined) return unavailable(undefined);
      if (isRateLimited(answer.status, answer.body) || answer.status >= 500) return unavailable(retryAfterOf(answer.retryAfter, now));
      if (answer.status === 401 || answer.status === 403) return { kind: 'REJECTED' };
      const parsed = schema.safeParse(answer.body);
      if (answer.status !== 200 || !parsed.success) return { kind: 'UNEXPECTED' };
      const connection = connectionIn(parsed.data.data) as { nodes: T[]; pageInfo: z.infer<typeof pageInfoSchema> };
      items.push(...connection.nodes);
      if (!connection.pageInfo.hasNextPage) return { kind: 'OK', items };
      // More rows but no cursor to reach them: reading on would repeat the first page.
      if (connection.pageInfo.endCursor === null) return { kind: 'UNEXPECTED' };
      after = connection.pageInfo.endCursor;
    }
    return { kind: 'OK', items };
  }

  private async send(accessToken: string, body: string): Promise<Answer | undefined> {
    try {
      const response = await this.fetchImpl(this.config.endpoints.graphqlUrl, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const parsed: unknown = await response.json().catch(() => ({}));
      return { status: response.status, body: parsed, retryAfter: response.headers.get('retry-after') };
    } catch {
      return undefined;
    }
  }
}
