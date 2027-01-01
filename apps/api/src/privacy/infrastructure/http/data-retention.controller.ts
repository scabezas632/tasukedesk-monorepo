import { Body, Controller, Get, Header, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { configureDataRetentionRequestSchema, dataRetentionPreviewSchema, dataRetentionSchema, previewDataRetentionRequestSchema } from '@tasuke/contracts';
import type { ConfigureDataRetentionRequest, DataRetention, DataRetentionPreview, PreviewDataRetentionRequest } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureDataRetention, GetDataRetention, PreviewDataRetention } from '../../application/data-retention.js';
import type { DataRetentionView } from '../../application/data-retention.js';
import { FIXED_RETENTION } from '../../domain/data-retention.js';

const answerOf = ({ ticketMonths, auditMonths, products, version, configuredAt }: DataRetentionView): DataRetention => ({
  ticketMonths,
  auditMonths,
  products: products.map((product) => ({ ...product })),
  version,
  configuredAt: configuredAt?.toISOString() ?? null,
  fixed: { ...FIXED_RETENTION },
});

/** How long the organization keeps its data (ADR-0191 §6), in both ways of installing. It says nothing about anybody; who reads it and who saves it, the use case decides (golden rule 9). */
@Controller({ path: 'privacy/retention', version: '1' })
@UseGuards(AgentAuthGuard)
export class DataRetentionController {
  constructor(
    private readonly getRetention: GetDataRetention,
    private readonly previewRetention: PreviewDataRetention,
    private readonly configureRetention: ConfigureDataRetention,
  ) {}

  /** The periods in force, or the proposed ones while nobody saved them. Of who administers the organization or a product, and of the privacy officer. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(dataRetentionSchema)
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<DataRetention> {
    return answerOf(orProblem(await this.getRetention.execute({ actor })));
  }

  /** How many tickets those periods would erase today. It is a POST because it takes the period of each product; it writes nothing. */
  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(dataRetentionPreviewSchema)
  @ApiProblems(401, 403, 422, 500)
  async preview(@Body({ schema: previewDataRetentionRequestSchema }) body: PreviewDataRetentionRequest, @CurrentActor() actor: AgentActorRef): Promise<DataRetentionPreview> {
    return orProblem(await this.previewRetention.execute({ actor, ...body }));
  }

  /**
   * Saves them, which is what lets anything be deleted; only who administers the organization. 409 `DATA_RETENTION_REACH_GREW` when they reach more tickets than the ones confirmed,
   * and `CONCURRENT_MODIFICATION` when somebody else saved meanwhile.
   */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(dataRetentionSchema)
  @ApiProblems(401, 403, 409, 422, 500)
  async configure(@Body({ schema: configureDataRetentionRequestSchema }) body: ConfigureDataRetentionRequest, @CurrentActor() actor: AgentActorRef): Promise<DataRetention> {
    return answerOf(orProblem(await this.configureRetention.execute({ actor, ...body })));
  }
}
