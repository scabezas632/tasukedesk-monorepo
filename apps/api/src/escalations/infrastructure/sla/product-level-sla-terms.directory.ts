import mongoose, { mongo } from 'mongoose';
import { levelTargetsOf } from '../../../products/application/ports/product-sla.reader.js';
import type { PolicySla, ProductPolicySlaReader } from '../../../products/application/ports/product-sla.reader.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from '../../application/ports/level-sla-terms.directory.js';
import { SlaReadUnavailableError } from '../../application/ports/sla-read-unavailable.error.js';

/**
 * R3 review: a failure of the store or of a transport, never a bug: an error of the MongoDB driver (unreachable, timed out, refused), Mongoose finding no
 * server to select or giving up on an operation it buffered while disconnected (a plain `MongooseError`, told apart only by its message), or a failed fetch.
 * The adapter translates it into `SlaReadUnavailableError`, the one failure the level clocks degrade on; anything else (a cast or validation error of Mongoose
 * included) surfaces as it is.
 */
const isStoreFailure = (error: unknown): boolean =>
  error instanceof mongo.MongoError ||
  error instanceof mongoose.Error.MongooseServerSelectionError ||
  (error instanceof mongoose.Error && error.name === 'MongooseError' && /buffering timed out/.test(error.message)) ||
  (error instanceof TypeError && error.message === 'fetch failed');

/**
 * Implements the escalations port `LevelSlaTermsDirectory` (ADR-0058 §6) with the products port `ProductPolicySlaReader` (ADR-0060): the product's SLA as
 * configured now, with the level targets of the policy of the ticket's company (or the default one).
 */
export class ProductLevelSlaTermsDirectory implements LevelSlaTermsDirectory {
  constructor(private readonly products: ProductPolicySlaReader) {}

  async termsOf(productId: string, companyId: string | null): Promise<Option<LevelSlaTerms>> {
    let read: Option<PolicySla>;
    try {
      read = await this.products.slaFor(productId, companyId);
    } catch (error) {
      if (isStoreFailure(error)) throw new SlaReadUnavailableError({ cause: error });
      throw error;
    }
    return read.map((sla) => {
      const unmeasured = new Set(sla.unmeasuredTakeTeamIds);
      return {
        policyId: sla.policyId,
        enabled: sla.enabled,
        enabledAt: sla.enabledAt,
        calendar: sla.calendar,
        calendarHistory: sla.calendarHistory,
        targetsFor: (level, priority) => levelTargetsOf(sla, level)?.[priority],
        unmeasuredTakeTeamIds: sla.unmeasuredTakeTeamIds,
        measuresTakeAt: (teamId) => !unmeasured.has(canonicalUuid(teamId) ?? teamId),
      };
    });
  }

  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    return this.products.policyNamesOf(productId);
  }
}
