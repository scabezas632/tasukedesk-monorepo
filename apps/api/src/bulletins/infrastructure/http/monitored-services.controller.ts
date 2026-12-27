import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { addMonitoredServicesRequestSchema, assignMonitoredServiceRequestSchema, monitoredServiceListSchema } from '@tasuke/contracts';
import type { AddMonitoredServicesRequest, AssignMonitoredServiceRequest, MonitoredServiceList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddMonitoredServices, AssignMonitoredService, ListMonitoredServices, RemoveMonitoredService } from '../../application/monitored-services.js';

/** The id of a service in a path. Any text up to a bound: what is not one of them is "not found" (404). */
const servicePath = z.object({ id: z.string().min(1).max(100) });
type ServicePath = z.infer<typeof servicePath>;

/**
 * The services of the monitoring and the components each one affects, over HTTP (ADR-0173 §7): who publishes sees and changes them; the use case decides (golden rule 9). Their names
 * are internal: no answer to a customer has them.
 */
@Controller({ path: 'monitoring/services', version: '1' })
@UseGuards(AgentAuthGuard)
export class MonitoredServicesController {
  constructor(
    private readonly listServices: ListMonitoredServices,
    private readonly addServices: AddMonitoredServices,
    private readonly assignService: AssignMonitoredService,
    private readonly removeService: RemoveMonitoredService,
  ) {}

  /** All of them, by name. One without components waits for somebody to say which one it is. */
  @Get()
  @ApiOk(monitoredServiceListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<MonitoredServiceList> {
    const services = orProblem(await this.listServices.execute({ actor }));
    return { items: services.map((service) => ({ ...service, components: [...service.components], lastAlertAt: service.lastAlertAt?.toISOString() ?? null })) };
  }

  /**
   * Adds services with the same components before their first alert. One that is in the table keeps its components and gets these too, so sending them again changes nothing. 409
   * `MONITORED_SERVICE_LIMIT_REACHED` over 1000.
   */
  @Post()
  @ApiNoContent({ description: 'The services are in the table with those components' })
  @ApiProblems(401, 403, 409, 422, 500)
  async add(@Body({ schema: addMonitoredServicesRequestSchema }) body: AddMonitoredServicesRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.addServices.execute({ actor, names: body.names, componentIds: body.componentIds }));
  }

  /** The components it affects from now on, in place of the ones it had; an empty list leaves it without one. */
  @Put(':id/components')
  @ApiNoContent({ description: 'The service affects those components' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async assign(@Param({ schema: servicePath }) path: ServicePath, @Body({ schema: assignMonitoredServiceRequestSchema }) body: AssignMonitoredServiceRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.assignService.execute({ actor, serviceId: path.id, componentIds: body.componentIds }));
  }

  /** Out of the table. The next alert that names it brings it back, without a component. */
  @Delete(':id')
  @ApiNoContent({ description: 'The service is not in the table' })
  @ApiProblems(401, 403, 404, 409, 500)
  async remove(@Param({ schema: servicePath }) path: ServicePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeService.execute({ actor, serviceId: path.id }));
  }
}
