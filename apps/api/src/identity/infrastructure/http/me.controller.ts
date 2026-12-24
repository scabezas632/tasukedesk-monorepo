import { Controller, Get, UseGuards } from '@nestjs/common';
import { meSchema } from '@tasuke/contracts';
import type { Me as WireMe } from '@tasuke/contracts';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { GetMe } from '../../application/get-me.js';
import { avatarWireOf } from './agent-avatar.wire.js';
import { preferencesWireOf } from './agent-preferences.wire.js';
import type { Me } from '../../application/get-me.js';
import { Caller, CallerGuard } from './caller.guard.js';

/** The wire shape of the answer. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (me: Me): WireMe => {
  if (me.kind !== 'AGENT') return me;
  // ADR-0030: the tenant admin mark keeps its published name on the wire.
  const { tenantAdmin, avatar, preferences, ...rest } = me;
  return {
    ...rest,
    platformAdmin: tenantAdmin,
    memberships: me.memberships.map((m) => ({ ...m })),
    knowledgeMemberships: me.knowledgeMemberships.map((m) => ({ ...m })),
    teamIds: [...me.teamIds],
    avatar: avatarWireOf(me.id, avatar),
    preferences: preferencesWireOf(preferences),
  };
};

/**
 * "Who is calling" over HTTP (ADR-0016): the route a client asks first, to know whom it is talking to. An agent (a Tasuke access token) is answered with what Tasuke Desk holds
 * for THIS request (golden rule 9) and a customer (the token their product signed and its `product-key`) with their own name and the product of their token. A route of its own
 * and a new path, so nothing that exists changes (ADR-0016). An adapter like the others (golden rule 3): the guard authenticates and the use case answers.
 */
@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(private readonly getMe: GetMe) {}

  /**
   * An agent: who they are, whether they are active, the tenant admin mark, their role in each product and their teams. A customer: who they are and the product of their token. No
   * e-mail of either. An API key, no credentials and a token of the other kind are a 401; a customer's product whose key set cannot be fetched is a 503.
   */
  @Get()
  @UseGuards(CallerGuard)
  @ApiOk(meSchema)
  @ApiProblems(401, 403, 500, 503) // 403: an agent of a suspended organization (F17). 503: a customer's product whose key set cannot be fetched (retry later); an agent's route has none, as a store that fails is a 500
  async get(@Caller() actor: AgentActorRef | ContactActor): Promise<WireMe> {
    return toWire(orProblem(await this.getMe.execute({ actor })));
  }
}
