import type { KnowledgeProduct } from '@tasuke/sdk';

/** What an agent may do in the Dojo of a product (ADR-0170 §9). */
export type ArticleAccess = KnowledgeProduct['access'];

const RANK: Readonly<Record<ArticleAccess, number>> = { READER: 0, AUTHOR: 1, EDITOR: 2, ADMIN: 3 };
/** What is offered; the API refuses the rest whatever the panel shows. */
export const articleAccessAllows = (access: ArticleAccess | undefined, needed: ArticleAccess): boolean => access !== undefined && RANK[access] >= RANK[needed];
