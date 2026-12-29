import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  changeLearningPathRequestSchema,
  completerListSchema,
  createLearningPathRequestSchema,
  learningPathCreatedSchema,
  learningPathListSchema,
  learningPathSavedSchema,
  learningPathSchema,
  listCompletersQuerySchema,
  listLearningPathsQuerySchema,
  saveLearningPathRequestSchema,
} from '@tasuke/contracts';
import type {
  ChangeLearningPathRequest,
  CompleterList,
  CreateLearningPathRequest,
  LearningPath,
  LearningPathCreated,
  LearningPathList,
  LearningPathSaved,
  ListCompletersQuery,
  ListLearningPathsQuery,
  SaveLearningPathRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetLearningPath, ListLearningPathCompleters, ListLearningPaths } from '../../application/learning-path-reading.js';
import { ArchiveLearningPath, ChangeLearningPath, CreateLearningPath, PublishLearningPath, RestoreLearningPath } from '../../application/learning-path-writing.js';
import { completerList } from './completion.views.js';

/** The id of a path in the address: any text up to a bound; what is not an id is a 404, the same as an id that does not exist. */
const learningPathPath = z.object({ id: z.string().min(1).max(100) });
type LearningPathPath = z.infer<typeof learningPathPath>;

/** The paths of a product, for its editors (ADR-0177 §3). Agents only: never a customer token nor a product API key. To anybody else of the team a path does not exist. */
@Controller({ path: 'knowledge/learning-paths', version: '1' })
@UseGuards(AgentAuthGuard)
export class LearningPathsController {
  constructor(
    private readonly listLearningPaths: ListLearningPaths,
    private readonly getLearningPath: GetLearningPath,
    private readonly createLearningPath: CreateLearningPath,
    private readonly changeLearningPath: ChangeLearningPath,
    private readonly publishLearningPath: PublishLearningPath,
    private readonly archiveLearningPath: ArchiveLearningPath,
    private readonly restoreLearningPath: RestoreLearningPath,
    private readonly listCompleters: ListLearningPathCompleters,
  ) {}

  /** The paths of a product, archived ones included, the last changed first, with how many people finished each. */
  @Get()
  @ApiOk(learningPathListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listLearningPathsQuerySchema }) query: ListLearningPathsQuery, @CurrentActor() actor: AgentActorRef): Promise<LearningPathList> {
    const items = orProblem(await this.listLearningPaths.execute({ actor, productId: query.productId }));
    return { items: items.map((item) => ({ ...item, languages: [...item.languages], courseIds: [...item.courseIds], updatedAt: item.updatedAt.toISOString() })) };
  }

  /** A new draft. It needs a title only. 422 `INVALID_LEARNING_PATH` names the field: its courses are of the same product, and not archived. 409 `LEARNING_PATH_LIMIT_REACHED`. */
  @Post()
  @ApiOk(learningPathCreatedSchema, { status: 201, description: 'The draft was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createLearningPathRequestSchema }) { productId, ...content }: CreateLearningPathRequest, @CurrentActor() actor: AgentActorRef): Promise<LearningPathCreated> {
    const { learningPathId, version } = orProblem(await this.createLearningPath.execute({ actor, productId, content }));
    return { id: learningPathId, version };
  }

  @Get(':id')
  @ApiOk(learningPathSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: learningPathPath }) path: LearningPathPath, @CurrentActor() actor: AgentActorRef): Promise<LearningPath> {
    const { courseIds, translations, updatedAt, ...view } = orProblem(await this.getLearningPath.execute({ actor, learningPathId: path.id }));
    return { ...view, courseIds: [...courseIds], translations: [...translations], updatedAt: updatedAt.toISOString() };
  }

  /** Changes the whole path. A published one keeps a description and a published course (422). Whoever finished it keeps it finished. 409 `CONCURRENT_MODIFICATION` when somebody changed it since `expectedVersion`. */
  @Put(':id')
  @ApiOk(learningPathSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async change(@Param({ schema: learningPathPath }) path: LearningPathPath, @Body({ schema: saveLearningPathRequestSchema }) { expectedVersion, ...content }: SaveLearningPathRequest, @CurrentActor() actor: AgentActorRef): Promise<LearningPathSaved> {
    return orProblem(await this.changeLearningPath.execute({ actor, learningPathId: path.id, expectedVersion, content }));
  }

  /** Shows the path to the customers. 422 `INVALID_LEARNING_PATH` names what is missing: a description, or a published course (`NONE_PUBLISHED`). */
  @Post(':id/publish')
  @HttpCode(200)
  @ApiOk(learningPathSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async publish(@Param({ schema: learningPathPath }) path: LearningPathPath, @Body({ schema: changeLearningPathRequestSchema }) body: ChangeLearningPathRequest, @CurrentActor() actor: AgentActorRef): Promise<LearningPathSaved> {
    return orProblem(await this.publishLearningPath.execute({ actor, learningPathId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Takes the path away from the customers and keeps it, with who finished it. Its courses are not touched. */
  @Post(':id/archive')
  @HttpCode(200)
  @ApiOk(learningPathSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: learningPathPath }) path: LearningPathPath, @Body({ schema: changeLearningPathRequestSchema }) body: ChangeLearningPathRequest, @CurrentActor() actor: AgentActorRef): Promise<LearningPathSaved> {
    return orProblem(await this.archiveLearningPath.execute({ actor, learningPathId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Brings an archived path back as a draft. */
  @Post(':id/restore')
  @HttpCode(200)
  @ApiOk(learningPathSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: learningPathPath }) path: LearningPathPath, @Body({ schema: changeLearningPathRequestSchema }) body: ChangeLearningPathRequest, @CurrentActor() actor: AgentActorRef): Promise<LearningPathSaved> {
    return orProblem(await this.restoreLearningPath.execute({ actor, learningPathId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Who finished the path, the last one first, by name and company; never their e-mail. */
  @Get(':id/completions')
  @ApiOk(completerListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async completions(@Param({ schema: learningPathPath }) path: LearningPathPath, @Query({ schema: listCompletersQuerySchema }) page: ListCompletersQuery, @CurrentActor() actor: AgentActorRef): Promise<CompleterList> {
    return completerList(orProblem(await this.listCompleters.execute({ actor, learningPathId: path.id, ...page })));
  }
}
