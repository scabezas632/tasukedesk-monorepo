import type { CustomFieldIdRewrite, CustomFieldOptionType, CustomFieldUnificationTickets } from '../../../products/application/ports/custom-field-unification-stores.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CustomFieldMergeDoc } from './custom-field-merge.schema.js';
import type { TicketDoc } from './ticket.schema.js';

/**
 * Implements the products port `CustomFieldUnificationTickets` (ADR-0120 §5 «Unificar») over the tickets of the tenant. Every query starts with the field id, so the
 * multikey index of the inbox filter (`tenantId, customFields.fieldId, customFields.value`, ADR-0118 §14) bounds it; no other index is needed.
 *
 * The rewrite never reads a value (ADR-0120 §9, golden rule 7): it reads the ids of the tickets to take, then two positional `$set` change, on the store's side,
 * the field id and key of the value's entry and the field id of its text under `pii`, each matched by the old id. A ticket holds one value per field, so the first
 * match is the only one. A ticket that already holds `to` keeps that value and loses the entry and the text of `from` (`$pull`), in either direction (a unification or
 * the revert of a failed one): never two values of one field, and the count of `from` reaches 0. The updates run in the unit of work of the caller, so a ticket
 * never keeps an entry and a text of different ids (which would not read).
 * The version of the ticket is not bumped: an agent's save of a ticket loaded before the pass still succeeds (the edit is kept). Before the switch it writes the old id
 * back, which the next pass takes; from the switch on, the merge recorded here (`custom_field_merges`) makes the ticket repository store it as the organization field's.
 */
export class MongoCustomFieldUnificationTickets implements CustomFieldUnificationTickets {
  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly merges: TenantScopedCollection<CustomFieldMergeDoc>,
  ) {}

  countHolding(fieldId: string): Promise<number> {
    return this.tickets.countDocuments({ 'customFields.fieldId': toBinary(fieldId) });
  }

  async holdsValueOutside(fieldId: string, type: CustomFieldOptionType, values: readonly string[]): Promise<boolean> {
    // A SELECT keeps one value; a MULTI_SELECT a list, which holds a value outside when one of its items is. Through the tenant-scoped query (ADR-0030), which joins the
    // unit of work of the caller: the first match is enough, and only its id is read, never a value.
    const value = type === 'SELECT' ? { $nin: [...values] } : { $elemMatch: { $nin: [...values] } };
    const found = await this.tickets.findOne({ customFields: { $elemMatch: { fieldId: toBinary(fieldId), value } } }, { projection: { _id: 1 } });
    return found !== null;
  }

  countHoldingIn(productId: string, fieldId: string): Promise<number> {
    return this.tickets.countDocuments({ productId: toBinary(productId), 'customFields.fieldId': toBinary(fieldId) });
  }

  rewriteBatch(rewrite: CustomFieldIdRewrite, limit: number): Promise<number> {
    return this.rewrite({}, rewrite, limit);
  }

  rewriteProductBatch(productId: string, rewrite: CustomFieldIdRewrite, limit: number): Promise<number> {
    return this.rewrite({ productId: toBinary(productId) }, rewrite, limit);
  }

  private async rewrite(scope: Record<string, unknown>, rewrite: CustomFieldIdRewrite, limit: number): Promise<number> {
    const from = toBinary(rewrite.from);
    const holding = await this.tickets.find({ ...scope, 'customFields.fieldId': from }, { projection: { _id: 1 }, limit });
    if (holding.length === 0) return 0;
    const ids = { $in: holding.map((t) => t._id) };
    const to = toBinary(rewrite.to);
    // A ticket that already holds `to` keeps that value: the entry of `from` and its text go, so no ticket ever holds two values of one field and the
    // count of `from` reaches 0. Matched on the store's side by the ids the ticket holds, so no value is read; it runs first, and the `$set` below then
    // matches only the tickets that do not hold `to`.
    const dropped = await this.tickets.updateMany(
      { _id: ids, 'customFields.fieldId': { $all: [from, to] } },
      { $pull: { customFields: { fieldId: from }, 'pii.customFieldTexts': { fieldId: from } } },
    );
    const entries = await this.tickets.updateMany({ _id: ids, 'customFields.fieldId': from }, { $set: { 'customFields.$.fieldId': to, 'customFields.$.key': rewrite.key } });
    await this.tickets.updateMany({ _id: ids, 'pii.customFieldTexts.fieldId': from }, { $set: { 'pii.customFieldTexts.$.fieldId': to } });
    return dropped.matchedCount + entries.matchedCount;
  }

  async recordMerge(rewrite: CustomFieldIdRewrite): Promise<void> {
    await this.merges.updateOne({ _id: toBinary(rewrite.from) }, { $set: { toFieldId: toBinary(rewrite.to), key: rewrite.key } }, { upsert: true });
  }
}
