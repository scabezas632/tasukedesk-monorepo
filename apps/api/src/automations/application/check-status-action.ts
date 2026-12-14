import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../../products/domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { InvalidAutomationRuleError } from '../domain/automation-rule.errors.js';
import { parseStatusActionScope } from '../domain/automation-rule.js';
import type { AutomationStatusScope } from '../domain/automation-rule.js';
import { statusActionObstacle } from '../domain/automation-status-flow.js';
import type { AutomationStatusObstacle } from '../domain/automation-status-flow.js';
import { authorize } from './automation-rule-administration.js';
import type { AutomationRuleAdministrationDeps } from './automation-rule-administration.js';
import type { AutomationProductDirectory } from './ports/automation-product.directory.js';

export interface CheckStatusActionDeps extends Pick<AutomationRuleAdministrationDeps, 'policy'> {
  readonly products: Pick<AutomationProductDirectory, 'productExists' | 'flowOf'>;
}

export interface CheckStatusActionQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  /** The trigger, the conditions and the status action of the rule, saved or not. */
  readonly scope: AutomationStatusScope;
}

/** `reason` is `null` exactly when it works. */
export interface StatusActionCheck {
  readonly works: boolean;
  readonly reason: AutomationStatusObstacle | null;
}

/**
 * ADR-0144 §4: whether the status action of a rule works from some status in the current version of its product's flow, and if from none, why. It is what the panel
 * warns about when the rule is saved or turned on; neither asks it, for an admin may write the rule before publishing the flow. The PRODUCT_ADMIN of the product, as
 * for the rule itself. The status is not checked to be the product's here: no edge reaches one that is not. Nothing is written.
 */
export class CheckStatusAction {
  constructor(private readonly deps: CheckStatusActionDeps) {}

  async execute(query: CheckStatusActionQuery): Promise<Result<StatusActionCheck, ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidAutomationRuleError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = await authorize(this.deps, query.actor, productId);
    if (allowed.isErr()) return allowed;
    const scope = parseStatusActionScope(query.scope);
    if (scope.isErr()) return scope;
    const flow = await this.deps.products.flowOf(productId);
    if (flow.isNone()) return Err(new ProductNotFoundError(productId)); // every product is born with version 1
    const reason = statusActionObstacle(flow.unwrap(), scope.unwrap()) ?? null;
    return Ok({ works: reason === null, reason });
  }
}
