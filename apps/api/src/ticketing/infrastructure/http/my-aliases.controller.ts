import { Controller, Get, UseGuards } from '@nestjs/common';
import { customerAliasListSchema } from '@tasuke/contracts';
import type { CustomerAliasList } from '@tasuke/contracts';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ListCustomerAliases } from '../../../products/application/list-customer-aliases.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';

/**
 * ADR-0116 §9 (`GET /v1/me/aliases`): the first selector of a group's widget, beside «Mis consultas» and the opening of a ticket through an alias, under `/v1/me`. The
 * read is the products context's (`ListCustomerAliases`); only a customer gets in (`ContactAuthGuard`), and only a group's customer is answered: a product's
 * widget, an agent's token, an API key and no credentials are a 401.
 */
@Controller({ path: 'me/aliases', version: '1' })
export class MyAliasesController {
  constructor(private readonly listCustomerAliases: ListCustomerAliases) {}

  /** The aliases the group offers now, in its administrator's order, each with its id, its label and the active topics under it. Not paged: at most fifty. */
  @Get()
  @UseGuards(ContactAuthGuard)
  @ApiOk(customerAliasListSchema)
  @ApiProblems(401, 403, 500, 503) // 403: ORIGIN_NOT_ALLOWED, a page outside the group's origins (ADR-0044)
  async list(@CurrentContact() actor: ContactActor): Promise<CustomerAliasList> {
    const { items } = orProblem(await this.listCustomerAliases.execute({ actor }));
    return { items: items.map((alias) => ({ id: alias.id, label: alias.label, topics: [...alias.topics] })) };
  }
}
