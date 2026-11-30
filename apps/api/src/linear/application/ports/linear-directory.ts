import type { LinearUnavailable } from './linear-oauth.js';

/** A team of the connected Linear workspace (`Team`: `id`, `name`, `key`, the prefix of its issue identifiers). */
export interface LinearTeam {
  readonly id: string;
  readonly name: string;
  readonly key: string;
}

/** A project a team can reach (`Project`: `id`, `name`). */
export interface LinearProject {
  readonly id: string;
  readonly name: string;
}

/**
 * A workflow state of a team (`WorkflowState`: `id`, `name`, `type`, `position`). `type` is Linear's category of the state: "triage", "backlog",
 * "unstarted", "started", "completed", "canceled" or "duplicate"; `position` orders the states of the team.
 */
export interface LinearWorkflowState {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly position: number;
}

/**
 * What a lookup answered. `REJECTED`: Linear refused the access token (401/403), so the grant is gone. `UNEXPECTED`: an answer the integration does not
 * read (a GraphQL error, even beside data, a shape it does not know). `TOO_MANY`: the list goes on past the lookup's page cap, so it is not answered in
 * part as if it were whole. `UNAVAILABLE`: Linear could not be reached, failed, rate-limited or sent a body that could not be read (`retryAt` from
 * `Retry-After`).
 */
export type LinearLookup<T> = { readonly kind: 'OK'; readonly items: readonly T[] } | { readonly kind: 'REJECTED' } | { readonly kind: 'UNEXPECTED' } | { readonly kind: 'TOO_MANY' } | LinearUnavailable;

/**
 * The teams, projects and workflow states of the connected workspace (ADR-0124 §1, §6), read with an access token of `LINEAR_ACCESS_TOKENS`. Archived ones
 * are left out (Linear's default). A team id Linear does not know answers no projects and no states. Nothing is logged: the requests carry a token.
 * - `teams`, `projectsOf`, `statesOf` list them for the panel, page by page up to a cap (`TOO_MANY` past it).
 * - `findTeam`, `findProject`, `findStates` ask Linear for given ids only, so checking a link never depends on how long the lists are: the rows found,
 *   none for an id Linear does not have (or, for a project or a state, one that is not the team's).
 */
export interface LinearDirectory {
  teams(accessToken: string, now: Date): Promise<LinearLookup<LinearTeam>>;
  projectsOf(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearProject>>;
  statesOf(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearWorkflowState>>;
  findTeam(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearTeam>>;
  findProject(accessToken: string, teamId: string, projectId: string, now: Date): Promise<LinearLookup<LinearProject>>;
  findStates(accessToken: string, teamId: string, stateIds: readonly string[], now: Date): Promise<LinearLookup<LinearWorkflowState>>;
}
