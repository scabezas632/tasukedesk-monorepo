import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsModule } from '../products/products.module.js';
import { KnowledgeAccessPolicy } from './application/knowledge-access.policy.js';
import { ListKnowledgeProducts } from './application/list-knowledge-products.js';
import type { KnowledgeProductDirectory } from './application/ports/knowledge-product.directory.js';
import { KnowledgeProductsController } from './infrastructure/http/knowledge-products.controller.js';
import { KNOWLEDGE_PRODUCT_DIRECTORY } from './knowledge.tokens.js';

/**
 * The knowledge context (ADR-0170 §11): the academy the panel calls «Dojo». Nest wiring only. It and `ticketing` never import each other (a lint rule checks it): what one needs of
 * the other goes through a published event or the panel. What it asks of a product comes through a port the products context implements.
 */
@Module({
  imports: [ProductsModule, IdentityModule],
  controllers: [KnowledgeProductsController],
  providers: [
    { provide: KnowledgeAccessPolicy, useFactory: () => new KnowledgeAccessPolicy() },
    {
      provide: ListKnowledgeProducts,
      useFactory: (products: KnowledgeProductDirectory, policy: KnowledgeAccessPolicy) => new ListKnowledgeProducts(products, policy),
      inject: [KNOWLEDGE_PRODUCT_DIRECTORY, KnowledgeAccessPolicy],
    },
  ],
})
export class KnowledgeModule {}
