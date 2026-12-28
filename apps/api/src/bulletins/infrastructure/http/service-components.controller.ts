import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import {
  componentGroupCreatedSchema,
  componentGroupOrderRequestSchema,
  createComponentGroupRequestSchema,
  createServiceComponentRequestSchema,
  serviceCatalogSchema,
  serviceComponentCreatedSchema,
  serviceComponentOrderRequestSchema,
  updateComponentGroupRequestSchema,
  updateServiceComponentRequestSchema,
} from '@tasuke/contracts';
import type {
  ComponentGroupCreated,
  ComponentGroupOrderRequest,
  CreateComponentGroupRequest,
  CreateServiceComponentRequest,
  ServiceCatalog,
  ServiceComponentCreated,
  ServiceComponentOrderRequest,
  UpdateComponentGroupRequest,
  UpdateServiceComponentRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetServiceCatalog } from '../../application/get-service-catalog.js';
import {
  CreateComponentGroup,
  CreateServiceComponent,
  DeleteComponentGroup,
  DeleteServiceComponent,
  ReorderComponentGroups,
  ReorderServiceComponents,
  UpdateComponentGroup,
  UpdateServiceComponent,
} from '../../application/service-catalog-administration.js';

/** The id of a group or a component in a path. Any text up to a bound: what is not one of them is "not found" (404). */
const entryPath = z.object({ id: z.string().min(1).max(100) });
type EntryPath = z.infer<typeof entryPath>;

/**
 * The components of Shirase over HTTP (ADR-0173 §3, §9): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err` into a
 * problem. Every route is an agent's; the use case decides who may (golden rule 9). The `order` routes are declared before the `:id` ones.
 */
@Controller({ version: '1' })
export class ServiceComponentsController {
  constructor(
    private readonly getCatalog: GetServiceCatalog,
    private readonly createGroup: CreateComponentGroup,
    private readonly updateGroup: UpdateComponentGroup,
    private readonly deleteGroup: DeleteComponentGroup,
    private readonly reorderGroups: ReorderComponentGroups,
    private readonly createComponent: CreateServiceComponent,
    private readonly updateComponent: UpdateServiceComponent,
    private readonly deleteComponent: DeleteServiceComponent,
    private readonly reorderComponents: ReorderServiceComponents,
  ) {}

  /** The groups in order with their components, the state of each and whether its public status page is on, the components without a group and the widgets of the organization: for any role in Desk, a Publicador and the administrator. */
  @Get('service-components')
  @UseGuards(AgentAuthGuard)
  @ApiOk(serviceCatalogSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<ServiceCatalog> {
    const view = orProblem(await this.getCatalog.execute({ actor }));
    // The schema serializes: it strips what it does not declare, and copies what it reads.
    return view as unknown as ServiceCatalog;
  }

  @Put('component-groups/order')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The groups are in that order' })
  @ApiProblems(401, 403, 409, 422, 500)
  async orderGroups(@Body({ schema: componentGroupOrderRequestSchema }) body: ComponentGroupOrderRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.reorderGroups.execute({ actor, groupIds: body.groupIds }));
  }

  /** The administrator of the organization adds a group, last. 422 `VISIBILITY_REQUIRED` without a choice when the organization has several widgets. */
  @Post('component-groups')
  @UseGuards(AgentAuthGuard)
  @ApiOk(componentGroupCreatedSchema, { status: 201, description: 'The group was added' })
  @ApiProblems(401, 403, 409, 422, 500)
  async addGroup(@Body({ schema: createComponentGroupRequestSchema }) body: CreateComponentGroupRequest, @CurrentActor() actor: AgentActorRef): Promise<ComponentGroupCreated> {
    const { groupId } = orProblem(await this.createGroup.execute({ actor, name: body.name, visibility: body.visibility }));
    return { id: groupId };
  }

  @Put('component-groups/:id')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The group has that name and is seen there' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeGroup(@Param({ schema: entryPath }) path: EntryPath, @Body({ schema: updateComponentGroupRequestSchema }) body: UpdateComponentGroupRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.updateGroup.execute({ actor, groupId: path.id, name: body.name, visibility: body.visibility }));
  }

  /** 409 `COMPONENT_GROUP_NOT_EMPTY` while it has components. */
  @Delete('component-groups/:id')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The group was deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async removeGroup(@Param({ schema: entryPath }) path: EntryPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteGroup.execute({ actor, groupId: path.id }));
  }

  @Put('service-components/order')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The components are in that order' })
  @ApiProblems(401, 403, 409, 422, 500)
  async orderComponents(@Body({ schema: serviceComponentOrderRequestSchema }) body: ServiceComponentOrderRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.reorderComponents.execute({ actor, groupId: body.groupId, componentIds: body.componentIds }));
  }

  /** A component, last in its group or among those without one. A visibility is only for one without a group (422 inside one). */
  @Post('service-components')
  @UseGuards(AgentAuthGuard)
  @ApiOk(serviceComponentCreatedSchema, { status: 201, description: 'The component was added' })
  @ApiProblems(401, 403, 409, 422, 500)
  async addComponent(@Body({ schema: createServiceComponentRequestSchema }) body: CreateServiceComponentRequest, @CurrentActor() actor: AgentActorRef): Promise<ServiceComponentCreated> {
    const { componentId } = orProblem(await this.createComponent.execute({ actor, name: body.name, description: body.description, groupId: body.groupId, visibility: body.visibility }));
    return { id: componentId };
  }

  @Put('service-components/:id')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The component is as sent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeComponent(@Param({ schema: entryPath }) path: EntryPath, @Body({ schema: updateServiceComponentRequestSchema }) body: UpdateServiceComponentRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.updateComponent.execute({ actor, componentId: path.id, name: body.name, description: body.description, groupId: body.groupId, visibility: body.visibility }));
  }

  @Delete('service-components/:id')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The component is not offered any more; one that a bulletin names is archived, so the bulletin still names it' })
  @ApiProblems(401, 403, 404, 409, 500)
  async removeComponent(@Param({ schema: entryPath }) path: EntryPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteComponent.execute({ actor, componentId: path.id }));
  }
}
