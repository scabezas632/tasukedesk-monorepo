import { Controller, Get, HttpCode, Param, Put, UseGuards } from '@nestjs/common';
import { customerBulletinListSchema } from '@tasuke/contracts';
import type { CustomerBulletinList } from '@tasuke/contracts';
import { z } from 'zod';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { MarkAffected } from '../../application/affected-customers.js';
import { ListCustomerBulletins } from '../../application/customer-bulletins.js';

/** Any text up to a bound: what is not a bulletin that this customer sees is "not found" (404). */
const bulletinPath = z.object({ bulletinId: z.string().min(1).max(100) });
type BulletinPath = z.infer<typeof bulletinPath>;

/** What a customer reads of the service (ADR-0173 §4), under `/v1/me`. Only a customer gets in, and what they see is decided by the widget of their token (golden rule 9). */
@Controller({ path: 'me/bulletins', version: '1' })
@UseGuards(ContactAuthGuard)
export class CustomerBulletinsController {
  constructor(
    private readonly listBulletins: ListCustomerBulletins,
    private readonly markBulletin: MarkAffected,
  ) {}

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

  /**
   * «Me pasa lo mismo» of an open incident: it counts this customer once, however many times it is said, and promises no answer. 404 `BULLETIN_NOT_FOUND` for what `GET
   * /v1/me/bulletins` does not show them; 409 `BULLETIN_NOT_AN_INCIDENT` for a maintenance and `BULLETIN_CLOSED` for what is still shown once resolved.
   */
  @Put(':bulletinId/affected')
  @HttpCode(204)
  @ApiNoContent({ description: 'It is counted' })
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  async markAffected(@Param({ schema: bulletinPath }) path: BulletinPath, @CurrentContact() actor: ContactActor): Promise<void> {
    orProblem(await this.markBulletin.execute({ actor, bulletinId: path.bulletinId }));
  }
}
