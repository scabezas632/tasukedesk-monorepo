import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CustomerIssuerTakenError, InvalidProductDataError, ProductAdministrationNotAllowedError, ProductOwnerUnavailableError, ProductPrefixTakenError } from '../domain/product.errors.js';
import { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { StatusCatalog } from '../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { HELP_DESK_LEVEL, Team } from '../domain/team.js';
import type { TeamRepository } from '../domain/team.repository.js';
import { Workflow } from '../domain/workflow.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';
import type { ProductOwnerGrant } from './ports/product-owner-grant.port.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';

/** How many times the whole unit of work runs before a ConcurrencyError is reported (F12). */
export const CREATE_PRODUCT_ATTEMPTS = 3;

/** The name of the help desk every product starts with (ADR-0030 section 4); a PRODUCT_ADMIN may rename it. */
export const SEEDED_HELP_DESK_NAME = 'Mesa de ayuda';

export interface CreateProductCommand {
  readonly actor: ActorRef;
  readonly name: string;
  /** 2 to 5 uppercase letters, unique and immutable (ADR-0018). */
  readonly prefix: string;
  /** ADR-0058 §8: the IANA zone of the product's SLA calendar, chosen by the creator (required; the panel offers the browser's zone). */
  readonly timeZone: string;
  /** ADR-0030 section 4: the creator becomes PRODUCT_ADMIN and a member of the seeded help desk unless this is `false`. Default `true`. */
  readonly ownerMembership?: boolean | undefined;
  readonly correlationId?: string;
}

// `CustomerIssuerTakenError` is in the repository's contract but cannot happen here: a new product has no customer identity yet.
export type CreateProductError =
  | ProductAdministrationNotAllowedError | InvalidProductDataError | ProductPrefixTakenError | CustomerIssuerTakenError | ProductOwnerUnavailableError | ConcurrencyError;

/**
 * ADR-0017: TENANT_ADMIN only. ADR-0020: the same transaction seeds the product's seven statuses (with the default
 * `NEW` one) and its default workflow, version 1 (and ADR-0058 §8: the product itself is born with its SLA on, with the default targets and hours in the
 * creator's zone), so a new product is configured and usable at once; only its level-1 team
 * (ADR-0025) is still needed before it takes tickets. If any of the three writes fails, none of them stays. Topics start
 * empty: they are the product's own subjects.
 *
 * ADR-0030 section 4 (modifies ADR-0020 and ADR-0025): the same unit of work also seeds the level-1 «Mesa de ayuda» team, so the
 * product takes tickets at once, and, unless `ownerMembership` is `false`, makes the creator its PRODUCT_ADMIN (through identity's
 * `ProductOwnerGrant`) and a member of that team. Both are recorded as events, so the audit trail keeps them. ADR-0026 is unchanged:
 * the grant is over a product that did not exist before this unit of work.
 */
export class CreateProduct {
  constructor(
    private readonly products: ProductRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly workflows: WorkflowRepository,
    private readonly teams: TeamRepository,
    private readonly owners: ProductOwnerGrant,
    private readonly policy: ProductCreationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateProductCommand): Promise<Result<{ productId: string }, CreateProductError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // Defence in depth: the Mongo driver already re-runs a write conflict inside `withTransaction` (two creations by the same admin both
    // granting on the agent document). This guards an optimistic-version conflict that surfaces outside it as a ConcurrencyError: the whole
    // unit of work is re-run, rolled back each time, and the last ConcurrencyError is reported once the attempts are spent.
    let outcome = await this.attempt(command, ctx);
    for (let attempt = 1; attempt < CREATE_PRODUCT_ATTEMPTS && outcome.isErr() && outcome.unwrapErr() instanceof ConcurrencyError; attempt += 1) {
      outcome = await this.attempt(command, ctx);
    }
    return outcome;
  }

  private attempt(command: CreateProductCommand, ctx: DomainContext): Promise<Result<{ productId: string }, CreateProductError>> {
    // The driver re-runs the callback after a transient error: the aggregates (ids, state, pending events) are built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ productId: string }, CreateProductError>> => {
      const created = Product.create({ name: command.name, prefix: command.prefix, timeZone: command.timeZone }, ctx);
      if (created.isErr()) return created;
      const product = created.unwrap();
      const saved = await this.products.save(product); // first: a taken prefix ends here, before anything else is written
      if (saved.isErr()) return saved;

      const { catalog, ids } = StatusCatalog.seed(product.id, ctx);
      const catalogSaved = await this.catalogs.save(catalog);
      if (catalogSaved.isErr()) return catalogSaved;
      const workflowSaved = await this.workflows.save(Workflow.seedDefault(product.id, ids, catalog, ctx));
      if (workflowSaved.isErr()) return workflowSaved;

      const helpDesk = mustSucceed(Team.create({ productId: product.id, name: SEEDED_HELP_DESK_NAME, level: HELP_DESK_LEVEL }, ctx));
      const owner = command.actor.type === 'AGENT' && command.ownerMembership !== false ? command.actor.agentId : undefined;
      if (owner !== undefined) {
        const granted = await this.owners.grantProductAdmin(owner, product.id, ctx); // first: a team member holds a role in the product (ADR-0017)
        if (granted.isErr()) return granted;
        mustSucceed(helpDesk.addMember(owner, ctx));
      }
      const teamSaved = await this.teams.save(helpDesk);
      if (teamSaved.isErr()) {
        const error = teamSaved.unwrapErr();
        return error.code === 'HELP_DESK_ALREADY_EXISTS' ? bug('a new product already has a help desk') : Err(error);
      }
      return Ok({ productId: product.id });
    });
  }
}

/** What cannot fail for a product created in this unit of work (a fresh id, a fixed name and level, an empty team): a failure is a bug. */
function mustSucceed<T, E extends Error>(result: Result<T, E>): T {
  if (result.isErr()) bug(result.unwrapErr().message);
  return result.unwrap();
}

function bug(message: string): never {
  throw new Error(`CreateProduct: ${message}`);
}
