import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { addTagRequestSchema, recolorTagRequestSchema, renameTagRequestSchema, tagCreatedSchema, tagListSchema } from '@tasuke/contracts';
import type { AddTagRequest, RecolorTagRequest, RenameTagRequest, TagCreated, TagList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListTags } from '../../application/list-tags.js';
import { AddTag, ArchiveTag, RecolorTag, RenameTag, RestoreTag } from '../../application/tag-catalog-administration.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The id of a tag in a path. Any text up to a bound: what is not a tag's id is "not found" (404), the same as an id that does not exist. */
const tagPath = z.object({ tagId: z.string().min(1).max(100) });
type TagPath = z.infer<typeof tagPath>;

/**
 * The tag catalog of a product over HTTP (ADR-0091 §1, §8): an adapter that translates a request into a command with an identified actor (golden rule 3) and
 * an `Err` into a problem. Every route is an agent's; the use case decides who may (golden rule 9): the PRODUCT_ADMIN of the product writes, every member of
 * the product reads. A tag is changed by its own id, which derives its product. Tags are internal: no customer route exposes them (ADR-0091 §6).
 */
@Controller({ version: '1' })
export class TagsController {
  constructor(
    private readonly addTag: AddTag,
    private readonly listTags: ListTags,
    private readonly renameTag: RenameTag,
    private readonly recolorTag: RecolorTag,
    private readonly archiveTag: ArchiveTag,
    private readonly restoreTag: RestoreTag,
  ) {}

  /** A PRODUCT_ADMIN adds a tag to the catalog. 409 `TAG_NAME_TAKEN` when any tag, archived included, has the name (without regard to letter case); 422 `TAG_CATALOG_FULL`. */
  @Post('products/:productId/tags')
  @UseGuards(AgentAuthGuard)
  @ApiOk(tagCreatedSchema, { status: 201, description: 'The tag was added' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async add(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: addTagRequestSchema }) body: AddTagRequest, @CurrentActor() actor: AgentActorRef): Promise<TagCreated> {
    const { tagId } = orProblem(await this.addTag.execute({ actor, productId: path.productId, name: body.name, color: body.color ?? null }));
    return { id: tagId };
  }

  /** The whole catalog of the product, archived tags included and flagged, in the order they were added. Every member of the product: 403 to anybody else. */
  @Get('products/:productId/tags')
  @UseGuards(AgentAuthGuard)
  @ApiOk(tagListSchema)
  @ApiProblems(401, 403, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<TagList> {
    const { items } = orProblem(await this.listTags.execute({ actor, productId: path.productId }));
    return { items: [...items] };
  }

  /** Tickets and companies keep the same tag id, so the new name shows everywhere. An archived tag can be renamed and stays archived. The same name writes nothing; 409 `TAG_NAME_TAKEN`. */
  @Put('tags/:tagId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The tag has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: tagPath }) path: TagPath, @Body({ schema: renameTagRequestSchema }) body: RenameTagRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameTag.execute({ actor, tagId: path.tagId, name: body.name }));
  }

  /** A color of the palette, or `null` for none. An archived tag can be recolored and stays archived. The same color writes nothing. */
  @Put('tags/:tagId/color')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The tag has that color' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async recolor(@Param({ schema: tagPath }) path: TagPath, @Body({ schema: recolorTagRequestSchema }) body: RecolorTagRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.recolorTag.execute({ actor, tagId: path.tagId, color: body.color }));
  }

  /** Tags are never deleted: an archived tag stays on tickets, companies and filters and is no longer offered to apply. Idempotent. */
  @Post('tags/:tagId/archive')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The tag is archived' })
  @ApiProblems(401, 403, 404, 500)
  async archive(@Param({ schema: tagPath }) path: TagPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.archiveTag.execute({ actor, tagId: path.tagId }));
  }

  /** Restores an archived tag; idempotent. Its name is still its own (uniqueness counts archived tags). */
  @Post('tags/:tagId/restore')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The tag is active' })
  @ApiProblems(401, 403, 404, 500)
  async restore(@Param({ schema: tagPath }) path: TagPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.restoreTag.execute({ actor, tagId: path.tagId }));
  }
}
