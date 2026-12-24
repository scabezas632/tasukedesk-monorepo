/** Who has an article open to edit it (ADR-0170 §1): a notice for the others, never a lock. */
export interface ArticleEditingStore {
  /** The agent is editing the article until `until`, or until they say it again. */
  mark(editing: { readonly articleId: string; readonly productId: string; readonly agentId: string; readonly until: Date }): Promise<void>;
  /** The agent stopped. Nothing happens when they were not editing it. */
  clear(articleId: string, agentId: string): Promise<void>;
  /** The agents editing the article at `now`. */
  editorsOf(articleId: string, now: Date): Promise<readonly string[]>;
}
