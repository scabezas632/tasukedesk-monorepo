import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type {
  CustomerIssuerTakenError,
  DefaultSlaPolicyNotDeletableError,
  InvalidSlaPolicyNameError,
  InvalidSlaSettingsError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  ProductPrefixTakenError,
  SlaPolicyLimitReachedError,
  SlaPolicyNameTakenError,
  SlaPolicyNotFoundError,
} from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { SlaPolicySet, SlaPolicyTargets } from '../domain/sla-policy.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

interface ProductCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly correlationId?: string;
}

export interface CreateSlaPolicyCommand extends ProductCommand {
  readonly name: string;
  readonly targets: SlaPolicyTargets;
}

export interface UpdateSlaPolicyCommand extends ProductCommand {
  /** The caller's text: it arrives in a path. */
  readonly policyId: string;
  readonly name: string;
  readonly targets: SlaPolicyTargets;
}

export interface SlaPolicyCommand extends ProductCommand {
  /** The caller's text: it arrives in a path or a body. */
  readonly policyId: string;
}

/** What every write of the product's configuration may answer; the last two are in the repository's contract and cannot happen here. */
type WriteError = ProductAdministrationNotAllowedError | ProductNotFoundError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError;
export type CreateSlaPolicyError = WriteError | InvalidSlaPolicyNameError | SlaPolicyNameTakenError | SlaPolicyLimitReachedError | InvalidSlaSettingsError;
export type UpdateSlaPolicyError = WriteError | SlaPolicyNotFoundError | InvalidSlaPolicyNameError | SlaPolicyNameTakenError | InvalidSlaSettingsError;
export type DeleteSlaPolicyError = WriteError | SlaPolicyNotFoundError | DefaultSlaPolicyNotDeletableError;
export type SetDefaultSlaPolicyError = WriteError | SlaPolicyNotFoundError;

/**
 * The one shape of every policy write (ADR-0060 §6, ADR-0017): the PRODUCT_ADMIN of the product decides (policy first, before anything is read), the product loads, its
 * behaviour decides, and the product is saved with its events, in one unit of work. A behaviour that changes nothing saves nothing.
 */
abstract class SlaPolicyWrite<C extends ProductCommand, T, E> {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  protected abstract decide(product: Product, command: C, ctx: DomainContext): Result<T, E>;

  async execute(command: C): Promise<Result<T, E | WriteError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<T, E | WriteError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const decided = this.decide(product, command, ctx);
      if (decided.isErr() || product.peekEvents().length === 0) return decided;
      const saved = await this.products.save(product);
      return saved.isErr() ? saved : decided;
    });
  }
}

/** ADR-0060 §1, §8.4, §8.5: a new policy of the product (not default), with its name and targets. Answers its id. */
export class CreateSlaPolicy extends SlaPolicyWrite<CreateSlaPolicyCommand, { readonly policyId: string }, CreateSlaPolicyError> {
  protected decide(product: Product, command: CreateSlaPolicyCommand, ctx: DomainContext): Result<{ readonly policyId: string }, CreateSlaPolicyError> {
    return product.createSlaPolicy({ name: command.name, targets: command.targets }, ctx).map((policyId) => ({ policyId }));
  }
}

/** ADR-0060 §4, §6: renames a policy and replaces its targets. Running clocks keep the targets they started with; the clocks that start after take these. */
export class UpdateSlaPolicy extends SlaPolicyWrite<UpdateSlaPolicyCommand, void, UpdateSlaPolicyError> {
  protected decide(product: Product, command: UpdateSlaPolicyCommand, ctx: DomainContext): Result<void, UpdateSlaPolicyError> {
    return product.updateSlaPolicy(command.policyId, { name: command.name, targets: command.targets }, ctx);
  }
}

/**
 * ADR-0060 §8.2, §8.3: deletes a policy that is not the default. Its companies fall back to the default policy: the assignments that name it stay where they are and every read
 * resolves them to the default (the policy id is never reused), so a delete writes one document whatever the number of companies.
 */
export class DeleteSlaPolicy extends SlaPolicyWrite<SlaPolicyCommand, void, DeleteSlaPolicyError> {
  protected decide(product: Product, command: SlaPolicyCommand, ctx: DomainContext): Result<void, DeleteSlaPolicyError> {
    return product.deleteSlaPolicy(command.policyId, ctx);
  }
}

/** ADR-0060 §1, §8.7: marks a policy as the default one; it applies to the companies without an assignment, for the clocks that start after. */
export class SetDefaultSlaPolicy extends SlaPolicyWrite<SlaPolicyCommand, void, SetDefaultSlaPolicyError> {
  protected decide(product: Product, command: SlaPolicyCommand, ctx: DomainContext): Result<void, SetDefaultSlaPolicyError> {
    return product.setDefaultSlaPolicy(command.policyId, ctx);
  }
}

/** ADR-0060 §6, ADR-0038: the policies of a product and the default one, read by every agent with a role in it and the tenant admin, as the SLA of the product is. */
export class ListSlaPolicies {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<SlaPolicySet, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    return loaded.isErr() ? loaded : Ok(loaded.unwrap().slaPolicies);
  }
}
