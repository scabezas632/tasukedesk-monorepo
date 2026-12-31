import type { TenantScopedCollection } from './tenant-scoped-collection.js';
import { toBinary } from './uuid-binary.js';
import type { Binary } from './uuid-binary.js';

/** One collection of a context whose documents exist only for a contact, and the filter that finds the ones of some of them. */
export interface ContactScopedCollection {
  readonly collection: Pick<TenantScopedCollection<object>, 'countDocuments' | 'deleteMany'>;
  readonly filter: (contactIds: { readonly $in: readonly Binary[] }) => Record<string, unknown>;
}

/**
 * The privacy port `PersonalDataHolder` (ADR-0191 §4) for a context whose data of a person is whole documents: it deletes them. Shaped like the port without importing it, as
 * `CollectionsProductEraser`: shared code knows no context.
 */
export class ContactDocumentsHolder<C extends string> {
  constructor(
    readonly context: C,
    private readonly collections: readonly ContactScopedCollection[],
  ) {}

  async erase(target: { readonly contactIds: readonly string[] }): Promise<void> {
    for (const { collection, filter } of this.collections) await collection.deleteMany(filter({ $in: target.contactIds.map(toBinary) }));
  }

  async remaining(target: { readonly contactIds: readonly string[] }): Promise<number> {
    const counts = await Promise.all(this.collections.map(({ collection, filter }) => collection.countDocuments(filter({ $in: target.contactIds.map(toBinary) }))));
    return counts.reduce((sum, count) => sum + count, 0);
  }
}
