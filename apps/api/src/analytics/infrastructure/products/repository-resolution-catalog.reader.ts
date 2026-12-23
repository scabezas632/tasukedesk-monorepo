import type { TagCatalogRepository } from '../../../products/domain/tag-catalog.repository.js';
import type { TopicTreeRepository } from '../../../products/domain/topic-tree.repository.js';
import type { ResolutionCatalogReader } from '../../application/ports/resolution-catalog.reader.js';

const namesById = (entries: readonly { readonly id: string; readonly name: string }[]): ReadonlyMap<string, string> => new Map(entries.map(({ id, name }) => [id, name]));

/** Each product has one tag catalog and one topic tree, so a query reads one document of each. */
export class RepositoryResolutionCatalogReader implements ResolutionCatalogReader {
  constructor(
    private readonly tags: TagCatalogRepository,
    private readonly topics: TopicTreeRepository,
  ) {}

  async tagNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    const catalog = await this.tags.findByProduct(productId);
    return namesById(catalog.isSome() ? catalog.unwrap().toSnapshot().tags : []);
  }

  async topicNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    const tree = await this.topics.findByProduct(productId);
    return namesById(tree.isSome() ? tree.unwrap().toSnapshot().topics : []);
  }
}
