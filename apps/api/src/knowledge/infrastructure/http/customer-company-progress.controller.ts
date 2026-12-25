import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { companyPersonListSchema, companyPersonSchema, listCompanyPeopleQuerySchema } from '@tasuke/contracts';
import type { Accomplishment, CompanyPerson, CompanyPersonList, ListCompanyPeopleQuery } from '@tasuke/contracts';
import { z } from 'zod';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetCompanyPerson, ListCompanyPeople } from '../../application/company-progress.js';
import type { Accomplishment as AccomplishmentState } from '../../domain/company-progress.js';

const personPath = z.object({ id: z.string().min(1).max(100) });
type PersonPath = z.infer<typeof personPath>;

const accomplishment = ({ id, title, completedAt, passedAt }: AccomplishmentState): Accomplishment => ({ id, title, completedAt: completedAt?.toISOString() ?? null, passedAt: passedAt?.toISOString() ?? null });

/**
 * What the people of a customer's company completed and passed (ADR-0170 §10), under `/v1/me`. 403 `COMPANY_PROGRESS_NOT_ALLOWED` unless their product says in the token that they follow it
 * (`companyScope`) and its administrator turned it on; with the token of a group, it is about the products of the group that did.
 */
@Controller({ path: 'me/company-progress', version: '1' })
@UseGuards(ContactAuthGuard)
export class CustomerCompanyProgressController {
  constructor(
    private readonly listPeople: ListCompanyPeople,
    private readonly getPerson: GetCompanyPerson,
  ) {}

  /** Who belongs to the company now and completed or passed something, by name, the customer included. Whoever did nothing is not there. */
  @Get('people')
  @ApiOk(companyPersonListSchema)
  @ApiProblems(401, 403, 422, 500, 503)
  async people(@Query({ schema: listCompanyPeopleQuerySchema }) page: ListCompanyPeopleQuery, @CurrentContact() actor: ContactActor): Promise<CompanyPersonList> {
    const { total, people, nextCursor } = orProblem(await this.listPeople.execute({ actor, ...page }));
    return { total, items: people.map(({ lastAt, ...person }) => ({ ...person, lastAt: lastAt.toISOString() })), nextCursor };
  }

  /** What one of them completed and passed, and when. 404 `COMPANY_PERSON_NOT_FOUND` for anybody who is not in that list. */
  @Get('people/:id')
  @ApiOk(companyPersonSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async person(@Param({ schema: personPath }) path: PersonPath, @CurrentContact() actor: ContactActor): Promise<CompanyPerson> {
    const { paths, articles, ...person } = orProblem(await this.getPerson.execute({ actor, personId: path.id }));
    return { ...person, paths: paths.map(accomplishment), articles: articles.map(accomplishment) };
  }
}
