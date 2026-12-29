import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { articleLanguageQuerySchema, companyPersonListSchema, companyPersonSchema, companySubjectListSchema, companySubjectQuerySchema, companySubjectSchema, listCompanyPeopleQuerySchema } from '@tasuke/contracts';
import type { ArticleLanguageQuery, CompanyPerson, CompanyPersonList, CompanySubject, CompanySubjectList, CompanySubjectQuery, ListCompanyPeopleQuery } from '@tasuke/contracts';
import { z } from 'zod';
import { AllowsPortalSession, ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetCompanyPerson, GetCompanySubject, ListCompanyPeople, ListCompanySubjects } from '../../application/company-progress.js';
import type { Accomplishment } from '../../domain/company-progress.js';

const idPath = z.object({ id: z.string().min(1).max(100) });
type IdPath = z.infer<typeof idPath>;

const datedOf = <T extends Pick<Accomplishment, 'completedAt' | 'passedAt'>>({ completedAt, passedAt, ...one }: T) => ({ ...one, completedAt: completedAt?.toISOString() ?? null, passedAt: passedAt?.toISOString() ?? null });
const lastDated = <T extends { readonly lastAt: Date }>({ lastAt, ...one }: T) => ({ ...one, lastAt: lastAt.toISOString() });

/**
 * What the people of a customer's company completed and passed (ADR-0170 §10), under `/v1/me`. 403 `COMPANY_PROGRESS_NOT_ALLOWED` unless their product says in the token that they follow it
 * (`companyScope`) and its administrator turned it on; with the token of a group, it is about the products of the group that did.
 */
@Controller({ path: 'me/company-progress', version: '1' })
@UseGuards(ContactAuthGuard)
@AllowsPortalSession()
export class CustomerCompanyProgressController {
  constructor(
    private readonly listPeople: ListCompanyPeople,
    private readonly getPerson: GetCompanyPerson,
    private readonly listSubjects: ListCompanySubjects,
    private readonly getSubject: GetCompanySubject,
  ) {}

  /** Who belongs to the company now and completed or passed something, by name, the customer included. Whoever did nothing is not there. */
  @Get('people')
  @ApiOk(companyPersonListSchema)
  @ApiProblems(401, 403, 422, 500, 503)
  async people(@Query({ schema: listCompanyPeopleQuerySchema }) page: ListCompanyPeopleQuery, @CurrentContact() actor: ContactActor): Promise<CompanyPersonList> {
    const { total, people, nextCursor } = orProblem(await this.listPeople.execute({ actor, ...page }));
    return { total, items: people.map(lastDated), nextCursor };
  }

  /** What one of them completed and passed, and when. 404 `COMPANY_PERSON_NOT_FOUND` for anybody who is not in that list. */
  @Get('people/:id')
  @ApiOk(companyPersonSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async person(@Param({ schema: idPath }) path: IdPath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor): Promise<CompanyPerson> {
    const { learningPaths, courses, articles, ...person } = orProblem(await this.getPerson.execute({ actor, personId: path.id, language }));
    return { ...person, learningPaths: learningPaths.map(datedOf), courses: courses.map(datedOf), articles: articles.map(datedOf) };
  }

  /** The same facts by path, by course and by article: what somebody of the company completed or passed, and how many of them did. */
  @Get('subjects')
  @ApiOk(companySubjectListSchema)
  @ApiProblems(401, 403, 422, 500, 503)
  async subjects(@Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor): Promise<CompanySubjectList> {
    return { items: orProblem(await this.listSubjects.execute({ actor, language })).map(lastDated) };
  }

  /** Who of them completed one or passed its exam, and when. 404 `COMPANY_SUBJECT_NOT_FOUND` for whatever is not in that list. */
  @Get('subjects/:id')
  @ApiOk(companySubjectSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async subject(@Param({ schema: idPath }) path: IdPath, @Query({ schema: companySubjectQuerySchema }) query: CompanySubjectQuery, @CurrentContact() actor: ContactActor): Promise<CompanySubject> {
    const { people, ...subject } = orProblem(await this.getSubject.execute({ actor, subjectId: path.id, ...query }));
    return { ...lastDated(subject), items: people.map(datedOf) };
  }
}
