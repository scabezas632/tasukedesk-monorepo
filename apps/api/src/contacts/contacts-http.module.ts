import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ContactsModule } from './contacts.module.js';
import { CompaniesController } from './infrastructure/http/companies.controller.js';
import { ContactsController } from './infrastructure/http/contacts.controller.js';

/**
 * The HTTP side of the contacts context (ADR-0016, ADR-0032): the controllers of the configuration API. They authenticate with the guards of the identity context, which
 * imports `ContactsModule` for its ports, so they live in a module of their own instead of in `ContactsModule` (that would be a cycle).
 */
@Module({
  imports: [IdentityModule, ContactsModule],
  controllers: [CompaniesController, ContactsController],
})
export class ContactsHttpModule {}
