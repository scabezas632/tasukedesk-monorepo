import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidSlaSettingsError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductNotFoundError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { uniqueSortedIds } from '../domain/product-sla.js';
import type { ProductSlaSettings } from '../domain/product-sla.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { TeamReader } from './ports/team.reader.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface UpdateProductSlaCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The whole SLA: it replaces what the product had. */
  readonly settings: ProductSlaSettings;
  readonly correlationId?: string;
}

/**
 * ADR-0136 §5: the ids of `ids` that are escalated teams of the product (level 2 or more), once each and sorted. An id that is no team at
 * all (or is no id) is simply left out; `refused` says that one cannot be in the list: the product's help desk, or a team of another product.
 */
async function escalatedTeamsOf(teams: TeamReader, productId: string, ids: readonly string[]): Promise<{ readonly kept: readonly string[]; readonly refused: boolean }> {
  const kept: string[] = [];
  let refused = false;
  for (const id of uniqueSortedIds(ids)) { // a caller that predates the list leaves it out
    const read = canonicalUuid(id) === undefined ? None : await teams.findById(id);
    if (read.isNone()) continue; // no team: no effect, and it goes out with this save
    const found = read.unwrap();
    if (found.productId !== productId || found.helpDesk) refused = true;
    else kept.push(found.id);
  }
  return { kept, refused };
}

export type UpdateProductSlaError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidSlaSettingsError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/**
 * ADR-0058 §8 (ADR-0017): the PRODUCT_ADMIN of the product turns its SLA on or off and sets the business calendar, the customer's targets, the level targets and
 * the ON_HOLD pause. Policy first; the whole set is replaced; the change is audited without its content. What it means for the clocks is the clocks'
 * business (ADR-0059): a clock keeps the targets it started with, a new calendar applies to the time still to run, and only tickets created while the SLA
 * is on get clocks (the product keeps when it was turned on).
 */
export class UpdateProductSla {
  constructor(
    private readonly products: ProductRepository,
    private readonly teams: TeamReader,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: UpdateProductSlaCommand): Promise<Result<void, UpdateProductSlaError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, UpdateProductSlaError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      // ADR-0136 §5: only escalated teams of this product; a team that does not exist any more is dropped, the help desk or another product's team is refused.
      const { kept, refused } = await escalatedTeamsOf(this.teams, productId, command.settings.unmeasuredTakeTeamIds);
      if (refused) return Err(new InvalidSlaSettingsError('unmeasuredTakeTeamIds', 'INVALID_TEAM'));
      const configured = product.configureSla({ ...command.settings, unmeasuredTakeTeamIds: kept }, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/**
 * The SLA of a product (the team switches of ADR-0136 only for the escalated teams it still has), read by every agent with a role in it (ADR-0038: configuration reads) and the tenant admin. A product created before ADR-0058 reads as
 * off, with the defaults over a placeholder zone.
 */
export class GetProductSla {
  constructor(
    private readonly products: ProductRepository,
    private readonly teams: TeamReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductSlaSettings, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    // ADR-0136 §5: an id that stopped being an escalated team of the product has no effect, so it is not shown either.
    const sla = loaded.unwrap().sla;
    const { kept } = await escalatedTeamsOf(this.teams, productId, sla.unmeasuredTakeTeamIds);
    return Ok({ ...sla, unmeasuredTakeTeamIds: uniqueSortedIds(kept) });
  }
}
