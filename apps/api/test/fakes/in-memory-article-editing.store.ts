import type { ArticleEditingStore } from '../../src/knowledge/application/ports/article-editing.store.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

type Editing = Parameters<ArticleEditingStore['mark']>[0];

/** Same contract as the Mongo store. */
export class InMemoryArticleEditingStore implements ArticleEditingStore {
  private readonly rows = new TenantRows<Editing>();

  mark(editing: Editing): Promise<void> {
    this.rows.set(`${editing.articleId}/${editing.agentId}`, editing);
    return Promise.resolve();
  }

  clear(articleId: string, agentId: string): Promise<void> {
    this.rows.delete(`${canonicalUuid(articleId) ?? ''}/${agentId}`);
    return Promise.resolve();
  }

  editorsOf(articleId: string, language: Editing['language'], now: Date): Promise<readonly string[]> {
    const id = canonicalUuid(articleId);
    const rows = this.rows.values().filter((row) => row.articleId === id && row.language === language && row.until.getTime() > now.getTime());
    return Promise.resolve(rows.map((row) => row.agentId).sort());
  }
}
