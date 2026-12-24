import { z } from 'zod';

/**
 * The academy («Dojo» in the panel, `knowledge` everywhere else: ADR-0170 §8). What an agent may do with the articles of a product, each including the one before: `READER` reads what
 * is published, `AUTHOR` writes drafts, `EDITOR` publishes and archives, `ADMIN` administers the product in both applications.
 */
export const knowledgeAccessSchema = z.enum(['READER', 'AUTHOR', 'EDITOR', 'ADMIN']);

export const knowledgeProductSchema = z
  .object({ id: z.uuid(), name: z.string(), active: z.boolean(), access: knowledgeAccessSchema })
  .meta({ id: 'KnowledgeProduct' });
export type KnowledgeProduct = z.infer<typeof knowledgeProductSchema>;

/** `GET /v1/knowledge/products`: the products the caller opens in Dojo, by name. As many as their roles, so there is no page. */
export const knowledgeProductListSchema = z.object({ items: z.array(knowledgeProductSchema) }).meta({ id: 'KnowledgeProductList' });
export type KnowledgeProductList = z.infer<typeof knowledgeProductListSchema>;
