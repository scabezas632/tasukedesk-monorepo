import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { chooseTicketSearchEngineRequestSchema, ticketSearchEngineViewSchema } from '@tasuke/contracts';
import type { ChooseTicketSearchEngineRequest, TicketSearchEngineView } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChooseTicketSearchEngine } from '../../application/choose-ticket-search-engine.js';
import { GetTicketSearchEngine } from '../../application/get-ticket-search-engine.js';

/**
 * ADR-0082 §2: the engine the organization's agents search tickets with, for its administrator (`platformAdmin` in the panel; the use cases decide it). A setting of the
 * organization in BOTH install modes, so it is not behind `SingleModeGuard`: in the hosted mode each organization chooses its own and the operator does not intervene.
 */
@Controller({ path: 'ticket-search', version: '1' })
@UseGuards(AgentAuthGuard)
export class TicketSearchEngineController {
  constructor(
    private readonly getEngine: GetTicketSearchEngine,
    private readonly chooseEngine: ChooseTicketSearchEngine,
  ) {}

  /** The engine chosen (`text` while nobody chose) and whether Atlas Search can serve it where the organization's tickets live: available, and its index status. */
  @Get('engine')
  @Header('Cache-Control', 'no-store')
  @ApiOk(ticketSearchEngineViewSchema)
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<TicketSearchEngineView> {
    return orProblem(await this.getEngine.execute({ actor }));
  }

  /**
   * Chooses the engine. Atlas Search only where the store has it (409 `SEARCH_ENGINE_UNAVAILABLE` on MongoDB Community); choosing it creates or updates its index and the
   * searches keep using the text indexes until it is `READY`. Going back to the text indexes is immediate. A change is audited with its author; the same engine records nothing.
   */
  @Put('engine')
  @Header('Cache-Control', 'no-store')
  @ApiOk(ticketSearchEngineViewSchema)
  @ApiProblems(401, 403, 409, 422, 500)
  async choose(@Body({ schema: chooseTicketSearchEngineRequestSchema }) body: ChooseTicketSearchEngineRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketSearchEngineView> {
    return orProblem(await this.chooseEngine.execute({ actor, engine: body.engine }));
  }
}
