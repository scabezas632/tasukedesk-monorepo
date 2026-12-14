import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';
import { InvalidWorkflowDataError } from '../domain/workflow.errors.js';
import type { ReopenStatusNotReferencedError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from '../domain/workflow.errors.js';
import { Workflow } from '../domain/workflow.js';
import type { TransitionInput } from '../domain/workflow.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const canonical = (value: unknown): unknown => (typeof value === 'string' ? (canonicalUuid(value) ?? value) : value);

/**
 * Ids are canonical (lower case) text inside: another spelling of the same id is the same id. A transition arrives as the caller typed it, so its ids are brought to the canonical
 * spelling here; anything that is not an id (or not even the right shape) is left as it is for the aggregate to refuse, which it does without repeating it.
 */
export function canonicalTransition(raw: TransitionInput): TransitionInput {
  const input: unknown = raw;
  if (!isObject(input)) return raw;
  const conditions = input.conditions;
  const canonicalConditions = isObject(conditions) && Array.isArray(conditions.teamIds) ? { ...conditions, teamIds: (conditions.teamIds as unknown[]).map(canonical) } : conditions;
  return { ...input, fromStatusId: canonical(input.fromStatusId), toStatusId: canonical(input.toStatusId), ...(conditions === undefined ? {} : { conditions: canonicalConditions }) } as unknown as TransitionInput;
}

export interface PublishWorkflowVersionCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  /** The version the admin edited. Publishing on top of any other one is a conflict: the other admin's change would be lost silently. */
  readonly basedOnVersion: number;
  /** The COMPLETE graph of the new version, not a delta. */
  readonly transitions: readonly TransitionInput[];
  readonly correlationId?: string;
}

export type PublishWorkflowVersionError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidWorkflowDataError | TransitionStatusNotAvailableError | SolvedTransitionRequiresValidatorError | ReopenStatusNotReferencedError | ConcurrencyError;

/**
 * ADR-0017: PRODUCT_ADMIN of the product edits the flow, and every edit creates the NEXT version (ADR-0020): earlier
 * versions are never touched, because tickets keep the one they were created with. The new version must point only at
 * the product's active statuses, carry the open-escalations validator on every way into SOLVED (golden rule 6), reference the status
 * that holds the REOPEN role (ADR-0035) and name only teams of this product in its conditions. Two admins cannot both publish the same number: the basis version
 * decides in the use case and a unique index backs it under a race.
 */
export class PublishWorkflowVersion {
  constructor(
    private readonly workflows: WorkflowRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly teams: TeamRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: PublishWorkflowVersionCommand): Promise<Result<{ number: number }, PublishWorkflowVersionError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ number: number }, PublishWorkflowVersionError>> => {
      const catalog = await loadStatusCatalog(this.catalogs, productId);
      if (catalog.isErr()) return catalog;
      const current = await this.workflows.findCurrent(productId);
      if (current.isNone()) return Err(new ProductNotFoundError(productId)); // every product is born with version 1
      if (current.unwrap().number !== command.basedOnVersion) return Err(new ConcurrencyError('Workflow', productId));

      const published = Workflow.publish({ productId: productId, basedOn: command.basedOnVersion, transitions: Array.isArray(command.transitions) ? command.transitions.map(canonicalTransition) : command.transitions }, catalog.unwrap(), ctx);
      if (published.isErr()) return published;
      const workflow = published.unwrap();
      // Conditions name teams by id: a team of another product (or none) would make a transition that nobody can run, or that the wrong people can.
      const teamIds = new Set(workflow.toSnapshot().transitions.flatMap((t) => t.conditions.teamIds));
      for (const teamId of teamIds) {
        const team = await this.teams.findById(teamId);
        if (team.isNone() || team.unwrap().productId !== productId) return Err(new InvalidWorkflowDataError('conditions'));
      }
      const saved = await this.workflows.save(workflow);
      if (saved.isErr()) return saved;
      return Ok({ number: workflow.number });
    });
  }
}
