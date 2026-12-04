import { Controller, Delete, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { mySubscriptionListSchema, subscriptionPathSchema } from '@tasuke/contracts';
import type { MySubscriptionList, SubscriptionPath } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { FollowCustomer } from '../../application/follow-customer.js';
import { ListMySubscriptions } from '../../application/list-my-subscriptions.js';
import { UnfollowCustomer } from '../../application/unfollow-customer.js';
import { mySubscriptionList, subscriptionTargetOf } from './my-subscriptions.wire.js';
import type { SubscriptionPathKind } from './my-subscriptions.wire.js';

/**
 * ADR-0140 §1, §6: the contacts and companies the agent who asks follows, under `/v1/me`. The agent guard authenticates and builds the actor, the use cases decide (golden
 * rule 9): an agent follows only for themself, and only what they read. Customers, API keys and no credentials are a 401. Nobody subscribes another person.
 */
@Controller({ path: 'me/subscriptions', version: '1' })
@UseGuards(AgentAuthGuard)
export class MySubscriptionsController {
  constructor(
    private readonly followCustomer: FollowCustomer,
    private readonly unfollowCustomer: UnfollowCustomer,
    private readonly listMySubscriptions: ListMySubscriptions,
  ) {}

  /**
   * The agent's subscriptions, newest first (at most 200, so no page). `name` is the contact's or the company's, and `companyName` the company of a contact; both are `null`
   * for what the agent can no longer read, so it can still be removed. No address and no phone ever travel here.
   */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mySubscriptionListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<MySubscriptionList> {
    return mySubscriptionList(orProblem(await this.listMySubscriptions.execute({ actor })));
  }

  /** Follows a contact. Idempotent: following what is already followed changes nothing. 404 for a contact the agent cannot read; 422 at 200 subscriptions. */
  @Put('contacts/:id')
  @ApiNoContent({ description: 'The contact is followed' })
  @ApiProblems(401, 403, 404, 422, 500)
  async followContact(@Param({ schema: subscriptionPathSchema }) path: SubscriptionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    await this.follow('contacts', path, actor);
  }

  /** Follows a company. Idempotent: following what is already followed changes nothing. 404 for a company the agent cannot read; 422 at 200 subscriptions. */
  @Put('companies/:id')
  @ApiNoContent({ description: 'The company is followed' })
  @ApiProblems(401, 403, 404, 422, 500)
  async followCompany(@Param({ schema: subscriptionPathSchema }) path: SubscriptionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    await this.follow('companies', path, actor);
  }

  /** Stops following a contact. Idempotent, and it needs no read check: one can always drop one's own. */
  @Delete('contacts/:id')
  @ApiNoContent({ description: 'The contact is not followed' })
  @ApiProblems(401, 403, 500)
  async unfollowContact(@Param({ schema: subscriptionPathSchema }) path: SubscriptionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    await this.unfollow('contacts', path, actor);
  }

  /** Stops following a company. Idempotent, and it needs no read check: one can always drop one's own. */
  @Delete('companies/:id')
  @ApiNoContent({ description: 'The company is not followed' })
  @ApiProblems(401, 403, 500)
  async unfollowCompany(@Param({ schema: subscriptionPathSchema }) path: SubscriptionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    await this.unfollow('companies', path, actor);
  }

  private async follow(kind: SubscriptionPathKind, path: SubscriptionPath, actor: AgentActorRef): Promise<void> {
    orProblem(await this.followCustomer.execute({ actor, target: subscriptionTargetOf(kind), targetId: path.id }));
  }

  private async unfollow(kind: SubscriptionPathKind, path: SubscriptionPath, actor: AgentActorRef): Promise<void> {
    orProblem(await this.unfollowCustomer.execute({ actor, target: subscriptionTargetOf(kind), targetId: path.id }));
  }
}
