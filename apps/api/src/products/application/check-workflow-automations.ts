import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { InvalidWorkflowDataError, ReopenStatusNotReferencedError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from '../domain/workflow.errors.js';
import { Workflow } from '../domain/workflow.js';
import type { TransitionInput } from '../domain/workflow.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { StoppedAutomationRule, WorkflowAutomationRules } from './ports/workflow-automation-rules.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { canonicalTransition } from './publish-workflow-version.js';
import { workflowOutlineOf } from './workflow-outline.js';

export interface CheckWorkflowAutomationsQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  /** The COMPLETE graph of the draft, as it would be published. */
  readonly transitions: readonly TransitionInput[];
}

export type CheckWorkflowAutomationsError =
  ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidWorkflowDataError | TransitionStatusNotAvailableError | SolvedTransitionRequiresValidatorError | ReopenStatusNotReferencedError;

/**
 * ADR-0144 §5: the enabled automation rules that change the status today and would stop doing so, from some status, with a draft of the flow. It is what the
 * panel warns about before publishing; publishing never asks it. The PRODUCT_ADMIN of the product, as to publish. The draft is the version it would be: one that
 * could not be published is refused as publishing it is, for it would stop nothing. Only its teams are not looked up here: an edge that names any team, whichever it
 * is, is one no automation takes. Nothing is written.
 */
export class CheckWorkflowAutomations {
  constructor(
    private readonly workflows: WorkflowRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly rules: WorkflowAutomationRules,
    private readonly policy: ProductConfigurationPolicy,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(query: CheckWorkflowAutomationsQuery): Promise<Result<readonly StoppedAutomationRule[], CheckWorkflowAutomationsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadStatusCatalog(this.catalogs, productId);
    if (loaded.isErr()) return loaded;
    const current = await this.workflows.findCurrent(productId);
    if (current.isNone()) return Err(new ProductNotFoundError(productId)); // every product is born with version 1
    const catalog = loaded.unwrap();
    const draft = Workflow.publish({ productId, basedOn: current.unwrap().number, transitions: query.transitions.map(canonicalTransition) }, catalog, this.contexts.create({ actor: query.actor }));
    if (draft.isErr()) return draft;
    return Ok(await this.rules.listStoppedBy(productId, workflowOutlineOf(catalog, current.unwrap()), workflowOutlineOf(catalog, draft.unwrap())));
  }
}
