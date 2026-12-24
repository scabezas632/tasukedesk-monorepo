/**
 * ADR-0170 §4: whether a product offers articles in its widget before a ticket. The knowledge context implements it (`KnowledgeArticleSuggestionSwitch`, bound through its
 * `KnowledgeStoreModule`), and products only says it in the form the widget already reads.
 */
export interface ArticleSuggestionSwitch {
  suggestsArticles(productId: string): Promise<boolean>;
}
