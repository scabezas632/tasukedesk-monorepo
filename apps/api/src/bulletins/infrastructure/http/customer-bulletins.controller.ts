import { Controller, Get, UseGuards } from '@nestjs/common';
import { customerBulletinListSchema } from '@tasuke/contracts';
import type { CustomerBulletinList } from '@tasuke/contracts';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ListCustomerBulletins } from '../../application/customer-bulletins.js';

/** What a customer reads of the service (ADR-0173 §4), under `/v1/me`. Only a customer gets in, and what they see is decided by the widget of their token (golden rule 9). */
@Controller({ path: 'me/bulletins', version: '1' })
@UseGuards(ContactAuthGuard)
export class CustomerBulletinsController {
  constructor(private readonly listBulletins: ListCustomerBulletins) {}

  /**
   * The bulletins that affect what the customer's widget shows, those closed in the last 24 hours too: the incidents and then the maintenances. Empty most of the time. A
   * product draws its own banner with it.
   */
  @Get()
  @ApiOk(customerBulletinListSchema)
  @ApiProblems(401, 403, 422, 500, 503)
  async list(@CurrentContact() actor: ContactActor): Promise<CustomerBulletinList> {
    const bulletins = await this.listBulletins.execute({ actor });
    return {
      items: bulletins.map(({ components, startedAt, schedule, publishedAt, closedAt, updates, ...bulletin }) => ({
        ...bulletin,
        components: [...components],
        startedAt: startedAt?.toISOString() ?? null,
        schedule: schedule === null ? null : { startsAt: schedule.startsAt.toISOString(), endsAt: schedule.endsAt.toISOString() },
        publishedAt: publishedAt.toISOString(),
        closedAt: closedAt?.toISOString() ?? null,
        updates: updates.map((update) => ({ ...update, at: update.at.toISOString() })),
      })),
    };
  }
}
