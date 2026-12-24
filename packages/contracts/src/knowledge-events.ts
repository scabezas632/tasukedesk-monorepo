import { z } from 'zod';

const id = z.uuid();
/** The facts every article event carries: which article, of which product. */
const articleFacts = z.strictObject({ articleId: id, productId: id });

/**
 * Payload contract of the knowledge events (outbox, ADR-0021, ADR-0170 §10). Ids and facts only: never the title, the summary nor the text of an article, which a strict object
 * refuses. Who changed it is the envelope's actor.
 */
export const knowledgeEventSchemas = {
  'knowledge.article-created': articleFacts,
  /** A new draft was saved, or the topics changed because one was deleted (ADR-0115 §2). */
  'knowledge.article-updated': articleFacts,
  'knowledge.article-draft-discarded': articleFacts,
  /** `number`: which published version of the article it is, from 1. */
  'knowledge.article-published': z.strictObject({ articleId: id, productId: id, number: z.int().min(1) }),
  'knowledge.article-archived': articleFacts,
  'knowledge.article-restored': articleFacts,
} as const;

export type KnowledgeEventType = keyof typeof knowledgeEventSchemas;
