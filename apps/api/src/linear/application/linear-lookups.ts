import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isLinearId } from '../domain/linear-ids.js';
import { LinearConnectionRevokedError, LinearLookupTooLargeError, LinearUnavailableError, LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearAccess, LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import type { LinearDirectory, LinearLookup, LinearProject, LinearTeam, LinearWorkflowState } from './ports/linear-directory.js';

export interface LinearLookupsDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly directory: LinearDirectory;
  readonly clock: Clock;
}

export type LinearLookupError = ProductAdministrationNotAllowedError | LinearAccessError | LinearLookupTooLargeError;

/**
 * Who looks up the workspace: whoever links a product to it, a PRODUCT_ADMIN of any product, and the organization administrator, who owns the connection
 * (as with the Slack channels to choose from). Roles come from Tasuke, never from Linear (golden rule 9).
 */
function mayLookUp(actor: ActorRef): Result<void, ProductAdministrationNotAllowedError> {
  const allowed = isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));
  return allowed ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
}

/**
 * What a lookup of Linear answered, as the use case's outcome: a refused token is the connection revoked at Linear (an administrator connects again); a
 * list past the lookup's cap is too large, never a part of it.
 */
export function lookedUp<T extends { readonly id: string }>(lookup: LinearLookup<T>): Result<readonly T[], LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError | LinearLookupTooLargeError> {
  switch (lookup.kind) {
    case 'OK':
      // A row whose id is no Linear id could never be linked (nor be sent back to Linear): it is left out.
      return Ok(lookup.items.filter((item) => isLinearId(item.id)));
    case 'REJECTED':
      return Err(new LinearConnectionRevokedError());
    case 'UNEXPECTED':
      return Err(new LinearUnexpectedResponseError());
    case 'TOO_MANY':
      return Err(new LinearLookupTooLargeError());
    case 'UNAVAILABLE':
      return Err(new LinearUnavailableError(lookup.retryAt));
  }
}

/** The policy, then a valid access token of the organization (`LINEAR_ACCESS_TOKENS`, refreshed when due), then the lookup. */
async function lookUp<T extends { readonly id: string }>(deps: LinearLookupsDeps, actor: ActorRef, read: (access: LinearAccess, now: Date) => Promise<LinearLookup<T>>): Promise<Result<readonly T[], LinearLookupError>> {
  const permitted = mayLookUp(actor);
  if (permitted.isErr()) return permitted;
  const access = await deps.accessTokens.accessToken(actor.tenantId);
  if (access.isErr()) return access;
  return lookedUp(await read(access.unwrap(), deps.clock.now()));
}

const byName = (a: { readonly name: string }, b: { readonly name: string }): number => a.name.localeCompare(b.name, 'en');

/** ADR-0124 §1: the teams of the connected workspace, to link a product to one, sorted by name. */
export class ListLinearTeams {
  constructor(private readonly deps: LinearLookupsDeps) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<readonly LinearTeam[], LinearLookupError>> {
    const teams = await lookUp(this.deps, query.actor, (access, now) => this.deps.directory.teams(access.accessToken, now));
    return teams.map((items) => [...items].sort(byName));
  }
}

/** ADR-0124 §1: the projects a team reaches, to choose the optional project of a product's link, sorted by name. A team id that is no Linear id: none. */
export class ListLinearProjects {
  constructor(private readonly deps: LinearLookupsDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly teamId: string }): Promise<Result<readonly LinearProject[], LinearLookupError>> {
    const permitted = mayLookUp(query.actor);
    if (permitted.isErr()) return permitted;
    if (!isLinearId(query.teamId)) return Ok([]);
    const projects = await lookUp(this.deps, query.actor, (access, now) => this.deps.directory.projectsOf(access.accessToken, query.teamId, now));
    return projects.map((items) => [...items].sort(byName));
  }
}

/** ADR-0124 §6: the workflow states of a team, for the status tables of a product's link, in the team's order (`position`). */
export class ListLinearWorkflowStates {
  constructor(private readonly deps: LinearLookupsDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly teamId: string }): Promise<Result<readonly LinearWorkflowState[], LinearLookupError>> {
    const permitted = mayLookUp(query.actor);
    if (permitted.isErr()) return permitted;
    if (!isLinearId(query.teamId)) return Ok([]);
    const states = await lookUp(this.deps, query.actor, (access, now) => this.deps.directory.statesOf(access.accessToken, query.teamId, now));
    return states.map((items) => [...items].sort((a, b) => a.position - b.position));
  }
}
