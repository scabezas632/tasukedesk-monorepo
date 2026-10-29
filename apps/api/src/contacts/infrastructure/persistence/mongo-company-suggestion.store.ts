import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CompanySuggestionCriteria, CompanySuggestionRow, CompanySuggestionStore } from '../../application/ports/company-suggestion.store.js';
import type { CompanySuggestionDoc } from './company-suggestion.schema.js';

/** The order of the list: the most contacts first, then the id of the row (`COMPANY_SUGGESTION_LIST_INDEX_KEY`). */
export const COMPANY_SUGGESTION_LIST_SORT = { contactCount: -1, _id: 1 } as const;

const PROJECTION = { domain: 1, contactCount: 1, dismissed: 1 } as const;

type Clause = Record<string, unknown>;

/** The query of a page, or `undefined` when nothing can match (a position whose id is not an id, which the BSON conversion would throw on). */
export function companySuggestionListFilter(criteria: CompanySuggestionCriteria): Clause | undefined {
  const base: Clause = { dismissed: criteria.includeDismissed ? { $in: [false, true] } : false, contactCount: { $gte: 1 } };
  if (criteria.after === undefined) return base;
  const after = canonicalUuid(criteria.after.id);
  if (after === undefined) return undefined;
  const { contactCount } = criteria.after;
  return { ...base, $or: [{ contactCount: { $gte: 1, $lt: contactCount } }, { contactCount, _id: { $gt: toBinary(after) } }] };
}

const rowOf = (doc: CompanySuggestionDoc): CompanySuggestionRow => ({ id: fromBinary(doc._id), domain: doc.domain, contactCount: doc.contactCount, dismissed: doc.dismissed });

/**
 * `company_suggestions` of the tenant of the context (ADR-0092 §3). Writes go through the model, so they join the unit of work in progress (the inbox
 * transaction of the recount, the admin's decision with its fact); the list goes through the driver, which compares BSON UUIDs with `$gt`.
 */
export class MongoCompanySuggestionStore implements CompanySuggestionStore {
  constructor(private readonly suggestions: TenantScopedCollection<CompanySuggestionDoc>) {}

  async record(domain: string, contactCount: number, newId: string): Promise<void> {
    if (contactCount > 0) {
      await this.suggestions.updateOne({ domain }, { $set: { contactCount }, $setOnInsert: { _id: toBinary(newId), dismissed: false } }, { upsert: true });
      return;
    }
    await this.suggestions.deleteOne({ domain, dismissed: false });
    await this.suggestions.updateOne({ domain, dismissed: true }, { $set: { contactCount: 0 } });
  }

  async find(domain: string): Promise<Option<CompanySuggestionRow>> {
    const doc = await this.suggestions.findOne({ domain }, { projection: PROJECTION });
    return doc === null ? None : Some(rowOf(doc));
  }

  async page(criteria: CompanySuggestionCriteria): Promise<readonly CompanySuggestionRow[]> {
    const filter = companySuggestionListFilter(criteria);
    if (filter === undefined) return [];
    const docs = await this.suggestions.driver.find(filter, { projection: PROJECTION, sort: COMPANY_SUGGESTION_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  async markDismissed(domain: string, dismissed: boolean): Promise<boolean> {
    const { matchedCount } = await this.suggestions.updateOne({ domain, dismissed: !dismissed }, { $set: { dismissed } });
    return matchedCount === 1;
  }
}
