import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { addCompanyDomainRequestSchema, companyCreatedSchema, companyListSchema, companySchema, createCompanyRequestSchema, listCompaniesQuerySchema, renameCompanyRequestSchema } from '@tasuke/contracts';
import type { AddCompanyDomainRequest, Company, CompanyCreated, CompanyList, CreateCompanyRequest, ListCompaniesQuery, RenameCompanyRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddCompanyDomain } from '../../application/add-company-domain.js';
import { CreateCompany } from '../../application/create-company.js';
import { GetCompany } from '../../application/get-company.js';
import { ListCompanies } from '../../application/list-companies.js';
import type { CompanyRow } from '../../application/ports/company.reader.js';
import { RemoveCompanyDomain } from '../../application/remove-company-domain.js';
import { RenameCompany } from '../../application/rename-company.js';

/** The id of a company in a path. Any text up to a bound: what is not a company's id is "not found" (404), the same as an id that does not exist. */
const companyPath = z.object({ companyId: z.string().min(1).max(100) });
type CompanyPath = z.infer<typeof companyPath>;
/** A company and one of its domains in a path. The domain is any text up to a bound: what is not a plain DNS name is a 422 naming the field, and a domain the company does not have is a no-op. */
const companyDomainPath = z.object({ companyId: z.string().min(1).max(100), domain: z.string().min(1).max(512) });
type CompanyDomainPath = z.infer<typeof companyDomainPath>;

/** The wire shape of a row. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (row: CompanyRow): Company => ({ ...row, domains: [...row.domains] });

/**
 * The registry of companies over HTTP (ADR-0016, ADR-0032): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err` into a
 * problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule 9): the registry is shared
 * by every product, so a PLATFORM_ADMIN keeps it and reads it, a PRODUCT_ADMIN of any product reads it (ADR-0036), and no product role keeps it. Nothing here knows a rule of the domain. The name of a company is free text:
 * it is audited and logged nowhere.
 */
@Controller({ path: 'companies', version: '1' })
export class CompaniesController {
  constructor(
    private readonly createCompany: CreateCompany,
    private readonly addCompanyDomain: AddCompanyDomain,
    private readonly listCompanies: ListCompanies,
    private readonly getCompany: GetCompany,
    private readonly renameCompany: RenameCompany,
    private readonly removeCompanyDomain: RemoveCompanyDomain,
  ) {}

  /** ADR-0032: a platform admin adds a company to the registry. 409 `COMPANY_NAME_TAKEN` when another has the name (compared without regard to letter case, blanks or accent form). */
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(companyCreatedSchema, { status: 201, description: 'The company was added' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createCompanyRequestSchema }) body: CreateCompanyRequest, @CurrentActor() actor: AgentActorRef): Promise<CompanyCreated> {
    const { companyId } = orProblem(await this.createCompany.execute({ actor, name: body.name }));
    return { id: companyId };
  }

  /** The registry, newest first, a page at a time, with the domains of each. A platform admin or a PRODUCT_ADMIN of any product (ADR-0036): 403 for any other agent. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(companyListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listCompaniesQuerySchema }) query: ListCompaniesQuery, @CurrentActor() actor: AgentActorRef): Promise<CompanyList> {
    const page = orProblem(
      await this.listCompanies.execute({
        actor,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(toWire), nextCursor: page.nextCursor };
  }

  /** One company, by its id (any spelling; what is not a company's id is a 404). A platform admin or a PRODUCT_ADMIN of any product (ADR-0036). */
  @Get(':companyId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(companySchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: companyPath }) path: CompanyPath, @CurrentActor() actor: AgentActorRef): Promise<Company> {
    return toWire(orProblem(await this.getCompany.execute({ actor, companyId: path.companyId })));
  }

  /**
   * ADR-0032 (updated): a platform admin renames a company, with the rules of the creation. 204; the same name writes nothing; the contacts linked to it stay linked. 409
   * `COMPANY_NAME_TAKEN` when another company has the name (compared without regard to letter case, blanks or accent form; a change of the letter case of its own name is fine).
   */
  @Put(':companyId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The company has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: companyPath }) path: CompanyPath, @Body({ schema: renameCompanyRequestSchema }) body: RenameCompanyRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameCompany.execute({ actor, companyId: path.companyId, name: body.name }));
  }

  /**
   * ADR-0032: a platform admin gives the company an e-mail domain, which is how an address finds its company. It is kept in its normalized form, and adding one the company
   * already has writes nothing. 409 `COMPANY_DOMAIN_TAKEN` when another company owns it; 422 `FREE_EMAIL_DOMAIN_NOT_ALLOWED` for a free mailbox provider and `INVALID_COMPANY_DATA`
   * (the field, never the value) for what is not a plain DNS name.
   */
  @Post(':companyId/domains')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The company has that domain' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async addDomain(@Param({ schema: companyPath }) path: CompanyPath, @Body({ schema: addCompanyDomainRequestSchema }) body: AddCompanyDomainRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.addCompanyDomain.execute({ actor, companyId: path.companyId, domain: body.domain }));
  }

  /**
   * ADR-0032 (updated): a platform admin takes a domain out of a company, in any form it is typed (`@ACME.example.com` and the case are fine). 204; a domain the company does not have
   * is a no-op (204, nothing written), as adding one it has. The contacts already linked to the company stay linked. 404 `COMPANY_NOT_FOUND`; 422 `INVALID_COMPANY_DATA` (the field,
   * never the value) for what is not a plain DNS name.
   */
  @Delete(':companyId/domains/:domain')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The company does not have that domain (any more)' })
  @ApiProblems(401, 403, 404, 422, 500)
  async removeDomain(@Param({ schema: companyDomainPath }) path: CompanyDomainPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeCompanyDomain.execute({ actor, companyId: path.companyId, domain: path.domain }));
  }
}
