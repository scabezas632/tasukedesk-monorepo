import type { ArticleLanguage } from '../../domain/article.js';

/** Who has an article open to edit it (ADR-0170 §1), and in which language (ADR-0172 §4): a notice for the others, never a lock. */
export interface ArticleEditingStore {
  /** The agent is editing the article until `until`, or until they say it again. `language`: the translation they write, the last one they said; `null` for the original. */
  mark(editing: { readonly articleId: string; readonly productId: string; readonly agentId: string; readonly language: ArticleLanguage | null; readonly until: Date }): Promise<void>;
  /** The agent stopped. Nothing happens when they were not editing it. */
  clear(articleId: string, agentId: string): Promise<void>;
  /** The agents editing that language of the article at `now`. */
  editorsOf(articleId: string, language: ArticleLanguage | null, now: Date): Promise<readonly string[]>;
}
