import type { ArticleSuggestionSwitch } from '../../products/application/ports/article-suggestion-switch.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';

/** Implements the products port (ADR-0170 §4): the setting of the academy that the customer's form carries. */
export class KnowledgeArticleSuggestionSwitch implements ArticleSuggestionSwitch {
  constructor(private readonly settings: Pick<KnowledgeSettingsRepository, 'of'>) {}

  async suggestsArticles(productId: string): Promise<boolean> {
    return (await this.settings.of(productId)).values.suggestsArticles;
  }
}
