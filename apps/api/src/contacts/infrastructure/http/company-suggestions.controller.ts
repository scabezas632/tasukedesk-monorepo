import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { companySuggestionListSchema, listCompanySuggestionsQuerySchema } from '@tasuke/contracts';
import type { CompanySuggestionList, ListCompanySuggestionsQuery } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DismissCompanySuggestion } from '../../application/dismiss-company-suggestion.js';
import { ListCompanySuggestions } from '../../application/list-company-suggestions.js';
import { RestoreCompanySuggestion } from '../../application/restore-company-suggestion.js';

/** The domain of a suggestion in a path, in any form it is typed, up to a bound: what is not a suggestion's domain (or not a domain at all) is a 404, never repeated. */
const suggestionPath = z.object({ domain: z.string().min(1).max(512) });
type SuggestionPath = z.infer<typeof suggestionPath>;

/**
 * ADR-0092 §3, §6: the suggestions of companies by domain over HTTP, additive in `/v1`. An adapter (golden rule 3): the guard only authenticates and the use case
 * decides (golden rule 9): only the organization admin (TENANT_ADMIN) reads and decides them, the one who writes companies; a PRODUCT_ADMIN, who reads the
 * registry, gets a 403. A suggestion shows a domain and a number, never a contact. Creating a company from one is `POST /v1/companies` and
 * `POST /v1/companies/:companyId/domains`, as always. A suggested domain may be a person's own: it is logged nowhere.
 */
@Controller({ path: 'company-suggestions', version: '1' })
export class CompanySuggestionsController {
  constructor(
    private readonly listSuggestions: ListCompanySuggestions,
    private readonly dismissSuggestion: DismissCompanySuggestion,
    private readonly restoreSuggestion: RestoreCompanySuggestion,
  ) {}

  /** The domains with the most contacts without company first, a page at a time; the dismissed ones too (flagged) with `includeDismissed=true`. A page may be short while a next one exists. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(companySuggestionListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listCompanySuggestionsQuerySchema }) query: ListCompanySuggestionsQuery, @CurrentActor() actor: AgentActorRef): Promise<CompanySuggestionList> {
    const page = orProblem(
      await this.listSuggestions.execute({
        actor,
        ...(query.includeDismissed === undefined ? {} : { includeDismissed: query.includeDismissed }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map((item) => ({ ...item })), nextCursor: page.nextCursor };
  }

  /** The domain is no longer suggested, until it is restored. Idempotent (a dismissed one is a 204 that writes nothing); audited in the admin's name. 404 `COMPANY_SUGGESTION_NOT_FOUND`. */
  @Post(':domain/dismiss')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The suggestion is dismissed' })
  @ApiProblems(401, 403, 404, 422, 500)
  async dismiss(@Param({ schema: suggestionPath }) path: SuggestionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.dismissSuggestion.execute({ actor, domain: path.domain }));
  }

  /** A dismissed suggestion is suggested again while it has contacts without company. Idempotent; audited in the admin's name. 404 `COMPANY_SUGGESTION_NOT_FOUND`. */
  @Post(':domain/restore')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The suggestion is not dismissed' })
  @ApiProblems(401, 403, 404, 422, 500)
  async restore(@Param({ schema: suggestionPath }) path: SuggestionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.restoreSuggestion.execute({ actor, domain: path.domain }));
  }
}
