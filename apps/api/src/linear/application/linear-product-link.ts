import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isLinearId } from '../domain/linear-ids.js';
import { LinearProductLink } from '../domain/linear-product-link.js';
import type { LinearCommentMode, LinearContentSwitches, LinearProductLinkSettings, LinearStateToStatus, StatusToLinearState } from '../domain/linear-product-link.js';
import { LinearProductLinkPolicy } from '../domain/linear-product-link.policy.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
import { LinearProductLinkInvalidError } from '../domain/linear.errors.js';
import type { LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { lookedUp } from './linear-lookups.js';
import type { LinearDirectory } from './ports/linear-directory.js';
import type { LinearProductCatalog } from './ports/linear-product-catalog.js';

export interface LinearProductLinkDeps {
  readonly links: LinearProductLinkRepository;
  readonly catalog: LinearProductCatalog;
  readonly accessTokens: LinearAccessTokens;
  readonly directory: LinearDirectory;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  readonly unitOfWork: UnitOfWork;
}

/** What the panel shows of a product's link: the settings with the names Linear gave when it was saved, and who linked and last changed it. */
export interface LinearProductLinkView {
  readonly productId: string;
  readonly settings: LinearProductLinkSettings;
  readonly linkedAt: Date;
  readonly linkedBy: string | null;
  readonly updatedAt: Date;
  readonly updatedBy: string | null;
}

const viewOf = (link: LinearProductLink): LinearProductLinkView => {
  const { productId, settings, linkedAt, linkedBy, updatedAt, updatedBy } = link.toSnapshot();
  return { productId, settings, linkedAt, linkedBy, updatedAt, updatedBy };
};

const policy = new LinearProductLinkPolicy();

/**
 * The canonical product id, once its PRODUCT_ADMIN asks; a product id that is no id is "not allowed" (as with the Slack channel), so nothing reaches a
 * store. Policy first, store second.
 */
function administered(actor: ActorRef, productId: string): Result<string, ProductAdministrationNotAllowedError> {
  const id = canonicalUuid(productId);
  if (id === undefined) return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  const permitted = policy.mayAdminister(actor, id);
  return permitted.isErr() ? permitted : Ok(id);
}

async function existing(deps: Pick<LinearProductLinkDeps, 'catalog'>, actor: ActorRef, productId: string): Promise<Result<string, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
  const id = administered(actor, productId);
  if (id.isErr()) return id;
  // After the policy, so a non-administrator learns nothing: a role that names a product the organization does not have (ADR-0030) reaches nothing.
  return (await deps.catalog.productExists(id.unwrap())) ? id : Err(new ProductNotFoundError(id.unwrap()));
}

/** ADR-0124 §1: the product's Linear link, or `null` while it has none (its new tickets create no issue). */
export class GetLinearProductLink {
  constructor(private readonly deps: Pick<LinearProductLinkDeps, 'links' | 'catalog'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<{ readonly link: LinearProductLinkView | null }, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = await existing(this.deps, query.actor, query.productId);
    if (productId.isErr()) return productId;
    const found = await this.deps.links.findByProduct(productId.unwrap());
    return Ok({ link: found.isSome() ? viewOf(found.unwrap()) : null });
  }
}

export interface ConfigureLinearProductLinkCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly commentMode: LinearCommentMode;
  readonly content: LinearContentSwitches;
  readonly statusesFromLinear: readonly LinearStateToStatus[];
  readonly statusesToLinear: readonly StatusToLinearState[];
}

export type ConfigureLinearProductLinkError = ProductAdministrationNotAllowedError | ProductNotFoundError | LinearProductLinkInvalidError | LinearAccessError | ConcurrencyError;

const invalid = (reason: LinearProductLinkInvalidError['reason']): Result<never, LinearProductLinkInvalidError> => Err(new LinearProductLinkInvalidError(reason));

/**
 * Links the product to a team of the organization's connected Linear workspace, or changes its link (ADR-0124 §1, §3, §4, §6). Its PRODUCT_ADMIN only.
 * 1. Ids that are no Linear id or no status id are refused before anything is asked.
 * 2. With an access token of the connection (`LINEAR_ACCESS_TOKENS`): the team must be one of the workspace's teams, the project one the team reaches,
 *    and every state of either table one of the team's workflow states. The names Linear answered are kept for display.
 * 3. Every status of either table must be an active status of the product (through `LinearProductCatalog`).
 * 4. The link is created, or changed in place; the same settings write nothing. A concurrent write answers `ConcurrencyError` (the caller retries).
 */
export class ConfigureLinearProductLink {
  constructor(private readonly deps: LinearProductLinkDeps) {}

  async execute(command: ConfigureLinearProductLinkCommand): Promise<Result<LinearProductLinkView, ConfigureLinearProductLinkError>> {
    const { accessTokens, directory, catalog, clock } = this.deps;
    const product = await existing(this.deps, command.actor, command.productId);
    if (product.isErr()) return product;
    const productId = product.unwrap();
    const stateIds = [...command.statusesFromLinear.map((row) => row.linearStateId), ...command.statusesToLinear.map((row) => row.linearStateId)];
    const statusIds = [...command.statusesFromLinear.map((row) => row.statusId), ...command.statusesToLinear.map((row) => row.statusId)].map((id) => canonicalUuid(id));
    const wellFormed = isLinearId(command.teamId) && (command.projectId === null || isLinearId(command.projectId)) && stateIds.every(isLinearId) && statusIds.every((id) => id !== undefined);
    if (!wellFormed) return invalid('INVALID_SETTINGS');

    const access = await accessTokens.accessToken(command.actor.tenantId);
    if (access.isErr()) return access;
    const { accessToken, workspaceId } = access.unwrap();
    const teams = lookedUp(await directory.teams(accessToken, clock.now()));
    if (teams.isErr()) return teams;
    const team = teams.unwrap().find((candidate) => candidate.id === command.teamId);
    if (team === undefined) return invalid('TEAM_NOT_FOUND');
    let project: LinearProductLinkSettings['project'] = null;
    if (command.projectId !== null) {
      const projects = lookedUp(await directory.projectsOf(accessToken, team.id, clock.now()));
      if (projects.isErr()) return projects;
      const found = projects.unwrap().find((candidate) => candidate.id === command.projectId);
      if (found === undefined) return invalid('PROJECT_NOT_IN_TEAM');
      project = { id: found.id, name: found.name };
    }
    if (stateIds.length > 0) {
      const states = lookedUp(await directory.statesOf(accessToken, team.id, clock.now()));
      if (states.isErr()) return states;
      const known = new Set(states.unwrap().map((state) => state.id));
      if (!stateIds.every((id) => known.has(id))) return invalid('STATE_NOT_IN_TEAM');
    }
    const active = new Set(await catalog.activeStatusIdsOf(productId));
    if (!statusIds.every((id) => id !== undefined && active.has(id))) return invalid('STATUS_NOT_IN_PRODUCT');

    const settings: LinearProductLinkSettings = {
      workspaceId,
      team: { id: team.id, name: team.name, key: team.key },
      project,
      commentMode: command.commentMode,
      content: { publicMessages: command.content.publicMessages, internalNotes: command.content.internalNotes },
      statusesFromLinear: command.statusesFromLinear,
      statusesToLinear: command.statusesToLinear,
    };
    const ctx = this.deps.contexts.create({ actor: command.actor });
    const found = await this.deps.links.findByProduct(productId);
    let link: LinearProductLink;
    if (found.isSome()) {
      link = found.unwrap();
      const changed = link.change(settings, ctx);
      if (changed.isErr()) return changed;
      if (!changed.unwrap()) return Ok(viewOf(link));
    } else {
      const created = LinearProductLink.link(productId, settings, ctx);
      if (created.isErr()) return created;
      link = created.unwrap();
    }
    const saved = await this.deps.unitOfWork.run(() => this.deps.links.save(link));
    if (saved.isErr()) return saved;
    return Ok(viewOf(link));
  }
}

/** ADR-0124 §1: the product is unlinked (the link is deleted with `linear.product-unlinked`); its new tickets create no issue. Idempotent. */
export class UnlinkProductFromLinear {
  constructor(private readonly deps: Pick<LinearProductLinkDeps, 'links' | 'contexts' | 'unitOfWork'>) {}

  async execute(command: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<void, ProductAdministrationNotAllowedError | ConcurrencyError>> {
    const productId = administered(command.actor, command.productId);
    if (productId.isErr()) return productId;
    const found = await this.deps.links.findByProduct(productId.unwrap());
    if (found.isNone()) return Ok(undefined);
    const link = found.unwrap();
    const ctx = this.deps.contexts.create({ actor: command.actor });
    return this.deps.unitOfWork.run(() => {
      link.unlink(ctx);
      return this.deps.links.delete(link);
    });
  }
}
