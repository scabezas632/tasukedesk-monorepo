import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { addTopicRequestSchema, listTopicsQuerySchema, moveTopicRequestSchema, renameTopicRequestSchema, topicCreatedSchema, topicListSchema, topicUsagesSchema } from '@tasuke/contracts';
import type { AddTopicRequest, ListTopicsQuery, MoveTopicRequest, RenameTopicRequest, TopicCreated, TopicList, TopicUsages } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddTopic } from '../../application/add-topic.js';
import { ArchiveTopic } from '../../application/archive-topic.js';
import { DeleteTopic } from '../../application/delete-topic.js';
import { GetTopicUsages } from '../../application/get-topic-usages.js';
import { ListTopics } from '../../application/list-topics.js';
import { MoveTopic } from '../../application/move-topic.js';
import { RenameTopic } from '../../application/rename-topic.js';
import { RestoreTopic } from '../../application/restore-topic.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The id of a topic in a path. Any text up to a bound: what is not a topic's id is "not found" (404), the same as an id that does not exist. */
const topicPath = z.object({ topicId: z.string().min(1).max(100) });
type TopicPath = z.infer<typeof topicPath>;

/**
 * The topics over HTTP (ADR-0016, ADR-0017, ADR-0020): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err` into a
 * problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule 9): the PRODUCT_ADMIN of
 * the product (the platform mark does not run a product it has no membership in). The topics of a product are added and listed under it; a topic is renamed and archived by its
 * own id, which derives its product (the use cases are keyed by it). The name is free text: it is audited and logged nowhere. Nothing here knows a rule of the domain.
 */
@Controller({ version: '1' })
export class TopicsController {
  constructor(
    private readonly addTopic: AddTopic,
    private readonly listTopics: ListTopics,
    private readonly renameTopic: RenameTopic,
    private readonly archiveTopic: ArchiveTopic,
    private readonly moveTopic: MoveTopic,
    private readonly restoreTopic: RestoreTopic,
    private readonly deleteTopic: DeleteTopic,
    private readonly getTopicUsages: GetTopicUsages,
  ) {}

  /** ADR-0020, ADR-0042: a PRODUCT_ADMIN adds a topic to the tree of the product, under `parentTopicId` or as a root. 409 `TOPIC_NAME_TAKEN` when an active sibling already
   * has the name (compared without regard to letter case); 422 `TOPIC_PARENT_NOT_AVAILABLE` or `TOPIC_DEPTH_EXCEEDED` (a fourth level). */
  @Post('products/:productId/topics')
  @UseGuards(AgentAuthGuard)
  @ApiOk(topicCreatedSchema, { status: 201, description: 'The topic was added' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async add(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: addTopicRequestSchema }) body: AddTopicRequest, @CurrentActor() actor: AgentActorRef): Promise<TopicCreated> {
    const { topicId } = orProblem(await this.addTopic.execute({ actor, productId: path.productId, name: body.name, parentTopicId: body.parentTopicId ?? null }));
    return { id: topicId };
  }

  /** The topics of the product, archived ones included and flagged, newest first, a page at a time. The PRODUCT_ADMIN of the product only: 403 to anybody else, whether the product exists or not. */
  @Get('products/:productId/topics')
  @UseGuards(AgentAuthGuard)
  @ApiOk(topicListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @Query({ schema: listTopicsQuerySchema }) query: ListTopicsQuery, @CurrentActor() actor: AgentActorRef): Promise<TopicList> {
    const page = orProblem(
      await this.listTopics.execute({
        actor,
        productId: path.productId,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: [...page.items], nextCursor: page.nextCursor };
  }

  /** A PRODUCT_ADMIN of the product of the topic renames it; the tickets keep pointing at the same id. The same name writes nothing; 409 `TOPIC_NAME_TAKEN` or `TOPIC_ARCHIVED`. */
  @Put('topics/:topicId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: topicPath }) path: TopicPath, @Body({ schema: renameTopicRequestSchema }) body: RenameTopicRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameTopic.execute({ actor, topicId: path.topicId, name: body.name }));
  }

  /**
   * ADR-0020: a PRODUCT_ADMIN of the product of the topic archives it; topics are never deleted (tickets keep pointing at them) and archiving is idempotent (204, nothing
   * written). 409 `TOPIC_HAS_ACTIVE_CHILDREN` (ADR-0042): its active children are archived or moved first.
   */
  @Post('topics/:topicId/archive')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic is archived' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: topicPath }) path: TopicPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.archiveTopic.execute({ actor, topicId: path.topicId }));
  }

  /**
   * ADR-0042: a PRODUCT_ADMIN of the product of the topic moves it, with its subtree, under `parentTopicId` (`null`: a root); ids never change, so tickets keep their topic.
   * The same parent writes nothing. 422 `TOPIC_MOVE_CYCLE`, `TOPIC_DEPTH_EXCEEDED` or `TOPIC_PARENT_NOT_AVAILABLE`; 409 `TOPIC_NAME_TAKEN` or `TOPIC_ARCHIVED`.
   */
  @Put('topics/:topicId/parent')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic hangs from that parent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async move(@Param({ schema: topicPath }) path: TopicPath, @Body({ schema: moveTopicRequestSchema }) body: MoveTopicRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.moveTopic.execute({ actor, topicId: path.topicId, parentTopicId: body.parentTopicId }));
  }

  /** ADR-0042: a PRODUCT_ADMIN of the product of the topic restores an archived topic; idempotent. 409 `TOPIC_PARENT_ARCHIVED` (its parent is archived) or `TOPIC_NAME_TAKEN`. */
  @Post('topics/:topicId/restore')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic is active' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: topicPath }) path: TopicPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.restoreTopic.execute({ actor, topicId: path.topicId }));
  }

  /**
   * ADR-0115 §2: where the topic is used, for the delete dialog: the tickets and children that block a delete and the quick replies, automation rules and survey exclusion
   * a delete cleans. The PRODUCT_ADMIN of the product of the topic, like deleting it.
   */
  @Get('topics/:topicId/usages')
  @UseGuards(AgentAuthGuard)
  @ApiOk(topicUsagesSchema)
  @ApiProblems(401, 403, 404, 500)
  async usages(@Param({ schema: topicPath }) path: TopicPath, @CurrentActor() actor: AgentActorRef): Promise<TopicUsages> {
    const usages = orProblem(await this.getTopicUsages.execute({ actor, topicId: path.topicId }));
    return { ...usages, children: [...usages.children], cannedResponses: [...usages.cannedResponses], automationRules: [...usages.automationRules], groupAliases: [...usages.groupAliases] };
  }

  /**
   * ADR-0115 §2: a PRODUCT_ADMIN of the product of the topic deletes it, active or archived, for good. 409 `TOPIC_HAS_TICKETS` when any ticket has it (archive it instead)
   * and `TOPIC_HAS_CHILDREN` when it has children, archived ones included. It leaves the quick replies, the automation rules (which are paused) and the survey's excluded
   * topics in the same transaction.
   */
  @Delete('topics/:topicId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic was deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async delete(@Param({ schema: topicPath }) path: TopicPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteTopic.execute({ actor, topicId: path.topicId }));
  }
}
