import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { expiredCopiesSchema, externalDestinationSchema, removalStopSchema, settleExpiredCopiesRequestSchema } from '@tasuke/contracts';
import type { ExpiredCopies, SettleExpiredCopiesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListExpiredCopies, RetryExpiredCopies, SettleExpiredCopies } from '../../application/external-copies-removing.js';

const groupPath = z.object({ destination: externalDestinationSchema, reason: removalStopSchema });
type GroupPath = z.infer<typeof groupPath>;

/**
 * What could not be removed outside of the tickets whose period was over (ADR-0191 §6, §7): no request says it, so it is here. Only the «Responsable de privacidad» gets in; the use
 * case decides (golden rule 9). They go together by destination and reason, because whatever stopped one stopped them all.
 */
@Controller({ path: 'privacy/retention/external-copies', version: '1' })
@UseGuards(AgentAuthGuard)
export class ExpiredCopiesController {
  constructor(
    private readonly listCopies: ListExpiredCopies,
    private readonly retryCopies: RetryExpiredCopies,
    private readonly settleCopies: SettleExpiredCopies,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(expiredCopiesSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<ExpiredCopies> {
    const groups = orProblem(await this.listCopies.execute({ actor }));
    return { items: groups.map(({ copies, ...group }) => ({ ...group, copies: copies.map(({ id, ticketId, ticketNumber, place, url }) => ({ id, ticketId, ticketNumber, place, url })) })) };
  }

  /** Tries them again. Nothing changes for `NOT_KNOWN`: nobody knows how to find those. */
  @Post(':destination/:reason/retry')
  @HttpCode(204)
  @ApiNoContent({ description: 'They are tried again now. Nothing changes for the ones of `NOT_KNOWN`' })
  @ApiProblems(401, 403, 422, 500)
  async retry(@Param({ schema: groupPath }) path: GroupPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.retryCopies.execute({ actor, ...path }));
  }

  /** Somebody erased these there: they leave the list, and the next ones come. */
  @Put(':destination/:reason')
  @ApiNoContent({ description: 'They are erased there' })
  @ApiProblems(401, 403, 422, 500)
  async erasedOutside(
    @Param({ schema: groupPath }) path: GroupPath,
    @Body({ schema: settleExpiredCopiesRequestSchema }) { ids }: SettleExpiredCopiesRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.settleCopies.execute({ actor, ...path, ids }));
  }
}
