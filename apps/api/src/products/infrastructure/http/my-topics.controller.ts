import { Controller, Get, UseGuards } from '@nestjs/common';
import { customerTopicListSchema } from '@tasuke/contracts';
import type { CustomerTopicList } from '@tasuke/contracts';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListCustomerTopics } from '../../application/list-customer-topics.js';

/**
 * The customer topics over HTTP (ADR-0042, slice 8d), beside "my tickets" under `/v1/me`: the topics a customer may choose when they open a ticket. Only a customer gets in
 * (`ContactAuthGuard`: the token their product signed and its `product-key`), so the product is the token's; an agent's token, an API key and no credentials are a 401.
 */
@Controller({ path: 'me/topics', version: '1' })
export class MyTopicsController {
  constructor(private readonly listCustomerTopics: ListCustomerTopics) {}

  /** The ACTIVE topics of the product of the token as one tree, by level and by name within a level: id, name, parent and depth. Not paged: a tree is small (ADR-0042). */
  @Get()
  @UseGuards(ContactAuthGuard)
  @ApiOk(customerTopicListSchema)
  @ApiProblems(401, 403, 422, 500, 503) // 403: ORIGIN_NOT_ALLOWED (ADR-0044); 422: TOPICS_REQUIRE_PRODUCT_KEY, a group's customer (ADR-0116 §9)
  async list(@CurrentContact() actor: ContactActor): Promise<CustomerTopicList> {
    const { items } = orProblem(await this.listCustomerTopics.execute({ actor }));
    return { items: [...items] };
  }
}
