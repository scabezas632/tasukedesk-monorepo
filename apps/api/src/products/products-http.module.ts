import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsController } from './infrastructure/http/products.controller.js';
import { StatusesController } from './infrastructure/http/statuses.controller.js';
import { WorkflowsController } from './infrastructure/http/workflows.controller.js';
import { TopicsController } from './infrastructure/http/topics.controller.js';
import { TeamsController } from './infrastructure/http/teams.controller.js';
import { ProductsModule } from './products.module.js';

/**
 * The HTTP side of the products context (ADR-0016): the controllers of the configuration API. They authenticate with the guards of the identity context, which imports
 * `ProductsModule` for its ports, so they live in a module of their own instead of in `ProductsModule` (that would be a cycle).
 */
@Module({
  imports: [IdentityModule, ProductsModule],
  controllers: [ProductsController, TeamsController, StatusesController, WorkflowsController, TopicsController],
})
export class ProductsHttpModule {}
