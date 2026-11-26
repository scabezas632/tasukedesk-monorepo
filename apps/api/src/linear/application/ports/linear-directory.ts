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
 * read (a GraphQL error, a shape it does not know). `UNAVAILABLE`: Linear could not be reached, failed or rate-limited (`retryAt` from `Retry-After`).
 */
export type LinearLookup<T> = { readonly kind: 'OK'; readonly items: readonly T[] } | { readonly kind: 'REJECTED' } | { readonly kind: 'UNEXPECTED' } | LinearUnavailable;

/**
 * The teams, projects and workflow states of the connected workspace (ADR-0124 §1, §6), read with an access token of `LINEAR_ACCESS_TOKENS`, page by page
 * up to a cap. Archived ones are left out (Linear's default). A team id Linear does not know answers no projects and no states. Nothing is logged: the
 * requests carry a token.
 */
export interface LinearDirectory {
  teams(accessToken: string, now: Date): Promise<LinearLookup<LinearTeam>>;
  projectsOf(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearProject>>;
  statesOf(accessToken: string, teamId: string, now: Date): Promise<LinearLookup<LinearWorkflowState>>;
}
