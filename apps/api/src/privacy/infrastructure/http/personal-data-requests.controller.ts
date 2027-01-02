import { Body, Controller, Get, Header, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  checkRequesterIdentityRequestSchema,
  extendPersonalDataRequestRequestSchema,
  listPersonalDataRequestsQuerySchema,
  openPersonalDataRequestRequestSchema,
  personalDataRequestOpenedSchema,
  personalDataRequestPageSchema,
  personalDataRequestSchema,
  rejectPersonalDataRequestRequestSchema,
} from '@tasuke/contracts';
import type {
  CheckRequesterIdentityRequest,
  ExtendPersonalDataRequestRequest,
  ListPersonalDataRequestsQuery,
  OpenPersonalDataRequestRequest,
  PersonalDataRequest,
  PersonalDataRequestOpened,
  PersonalDataRequestPage,
  RejectPersonalDataRequestRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetPersonalDataRequest, ListPersonalDataRequests } from '../../application/personal-data-request-reading.js';
import type { PersonalDataRequestView } from '../../application/personal-data-request-reading.js';
import { AnswerPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, OpenPersonalDataRequest, RejectPersonalDataRequest } from '../../application/personal-data-request-writing.js';

/** The id of a request in a path. Any text up to a bound: what is not one of them is "not found" (404). */
const requestPath = z.object({ id: z.string().min(1).max(100) });
type RequestPath = z.infer<typeof requestPath>;

const bodyOf = (view: PersonalDataRequestView): PersonalDataRequest => ({
  ...view,
  extension: view.extension === null ? null : { ...view.extension, at: view.extension.at.toISOString() },
  run:
    view.run === null
      ? null
      : {
          ...view.run,
          confirmedAt: view.run.confirmedAt.toISOString(),
          startsAt: view.run.startsAt.toISOString(),
          startedAt: view.run.startedAt?.toISOString() ?? null,
          finishedAt: view.run.finishedAt?.toISOString() ?? null,
          external: view.run.external.map((one) => ({ ...one, copies: [...one.copies], doneAt: one.doneAt?.toISOString() ?? null })),
          steps: view.run.steps.map((step) => ({ ...step, at: step.at?.toISOString() ?? null })),
        },
  file:
    view.file === null
      ? null
      : { ...view.file, askedAt: view.file.askedAt.toISOString(), endedAt: view.file.endedAt?.toISOString() ?? null, expiresAt: view.file.expiresAt?.toISOString() ?? null },
  frozen: view.frozen === null ? null : { ...view.frozen, at: view.frozen.at.toISOString() },
  corrected: view.corrected.map((one) => ({ ...one, at: one.at.toISOString(), fields: [...one.fields] })),
  outcome: view.outcome === null ? null : { ...view.outcome, at: view.outcome.at.toISOString() },
  openedAt: view.openedAt.toISOString(),
});

/**
 * «Privacidad» over HTTP (ADR-0191 §1): what people ask about their own data. Only the «Responsable de privacidad» gets in, whoever administers the organization included; the use
 * case decides (golden rule 9). Its answers name people, so none is cached, and nothing in this file logs. Nothing here writes to the person (golden rule 1).
 */
@Controller({ path: 'privacy/requests', version: '1' })
@UseGuards(AgentAuthGuard)
export class PersonalDataRequestsController {
  constructor(
    private readonly listRequests: ListPersonalDataRequests,
    private readonly getRequest: GetPersonalDataRequest,
    private readonly openRequest: OpenPersonalDataRequest,
    private readonly checkIdentity: CheckRequesterIdentity,
    private readonly extendRequest: ExtendPersonalDataRequest,
    private readonly answerRequest: AnswerPersonalDataRequest,
    private readonly rejectRequest: RejectPersonalDataRequest,
  ) {}

  /** The open ones, the one that is due first at the top, or the closed ones from the last. A page at a time. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(personalDataRequestPageSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listPersonalDataRequestsQuerySchema }) query: ListPersonalDataRequestsQuery, @CurrentActor() actor: AgentActorRef): Promise<PersonalDataRequestPage> {
    const { items, nextCursor } = orProblem(await this.listRequests.execute({ actor, ...query }));
    return { items: items.map(bodyOf), nextCursor };
  }

  /** Writes down what somebody asked. 201 answers its number, to give it to them. The deadline runs from the day they asked. */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOk(personalDataRequestOpenedSchema, { status: 201, description: 'The request is open' })
  @ApiProblems(401, 403, 409, 422, 500)
  async open(@Body({ schema: openPersonalDataRequestRequestSchema }) body: OpenPersonalDataRequestRequest, @CurrentActor() actor: AgentActorRef): Promise<PersonalDataRequestOpened> {
    const { requestId, number } = orProblem(await this.openRequest.execute({ actor, ...body }));
    return { id: requestId, number };
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOk(personalDataRequestSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<PersonalDataRequest> {
    return bodyOf(orProblem(await this.getRequest.execute({ actor, requestId: path.id })));
  }

  /** How the officer knew that it was them. 409 for a closed request, as every change of one. */
  @Put(':id/identity-check')
  @ApiNoContent({ description: 'The identity check is as sent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async identityCheck(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: checkRequesterIdentityRequestSchema }) body: CheckRequesterIdentityRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.checkIdentity.execute({ actor, requestId: path.id, identityCheck: body.identityCheck }));
  }

  /** Thirty days more, once and before it expires. 409 `PERSONAL_DATA_REQUEST_NOT_EXTENDABLE` otherwise, and for a freeze. */
  @Post(':id/extension')
  @ApiNoContent({ description: 'The deadline is extended' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async extend(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: extendPersonalDataRequestRequestSchema }) body: ExtendPersonalDataRequestRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.extendRequest.execute({ actor, requestId: path.id, reason: body.reason }));
  }

  /**
   * It was attended by hand: the request closes, forgets who asked and deletes the file it had. 409 `PERSONAL_DATA_IDENTITY_NOT_CHECKED` before the identity is checked,
   * `PERSONAL_DATA_ERASURE_NOT_DONE` for an erasure, which ends by itself, and `PERSONAL_DATA_FREEZE_NOT_DONE` before the data are frozen.
   */
  @Post(':id/answer')
  @ApiNoContent({ description: 'The request is answered' })
  @ApiProblems(401, 403, 404, 409, 500)
  async answer(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.answerRequest.execute({ actor, requestId: path.id }));
  }

  /** Closes it without doing what was asked, with the reason. Nothing is sent to the person: the officer tells them. */
  @Post(':id/rejection')
  @ApiNoContent({ description: 'The request is rejected' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async reject(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: rejectPersonalDataRequestRequestSchema }) body: RejectPersonalDataRequestRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.rejectRequest.execute({ actor, requestId: path.id, reason: body.reason }));
  }
}
