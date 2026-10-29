import { Module, RequestMethod } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ContactsModule } from './contacts.module.js';
import { CompaniesController } from './infrastructure/http/companies.controller.js';
import { CompanySuggestionsController } from './infrastructure/http/company-suggestions.controller.js';
import { ContactDirectoryController } from './infrastructure/http/contact-directory.controller.js';
import { ContactsController } from './infrastructure/http/contacts.controller.js';
import { CustomerCorsMiddleware } from './infrastructure/http/customer-cors.middleware.js';

/**
 * The HTTP side of the contacts context (ADR-0016, ADR-0032, ADR-0057): the controllers of the configuration API (the suggestions of companies of ADR-0092 included) and the directory of contacts. They authenticate with the guards of the identity context, which
 * imports `ContactsModule` for its ports, so they live in a module of their own instead of in `ContactsModule` (that would be a cycle).
 */
@Module({
  imports: [IdentityModule, ContactsModule],
  controllers: [CompaniesController, CompanySuggestionsController, ContactsController, ContactDirectoryController],
})
export class ContactsHttpModule implements NestModule {
  /** ADR-0044: the CORS of the customer routes, decided by the middleware from the path (it answers nothing on any other route). */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CustomerCorsMiddleware).forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
