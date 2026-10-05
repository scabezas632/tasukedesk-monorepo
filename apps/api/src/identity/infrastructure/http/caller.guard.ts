import { createParamDecorator, Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ContactAuthGuard, contactActorOf } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { PRODUCT_KEY_HEADER } from '../../../contacts/infrastructure/http/product-key.header.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { AgentAuthGuard, agentActorOf } from './agent-auth.guard.js';

interface RequestWithHeaders {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/**
 * Authenticates a PERSON: an agent (a Tasuke access token) or a customer (the token their product signed and its `product-key`). The header that is present says which
 * mechanism to ask, as on the routes the two kinds of caller share (`GET /v1/tickets/:id`): a request that names a product with `product-key` is a customer's, one without it
 * is an agent's. An agent token sent with a `product-key` is refused by the customer guard (its audience is `tasuke-api`, not `tasuke-contact`), and a customer token without
 * one by the agent guard: the two kinds of token are never interchangeable (golden rule 10). An API key is neither (it goes in `X-API-Key`, which this guard never reads), so
 * it is a 401. This only chooses: each guard authenticates by itself, answers its own failures and leaves its own actor, and the use case authorizes (golden rule 9).
 */
@Injectable()
export class CallerGuard implements CanActivate {
  constructor(
    @Inject(ContactAuthGuard) private readonly contact: ContactAuthGuard,
    @Inject(AgentAuthGuard) private readonly agent: AgentAuthGuard,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    const { headers } = context.switchToHttp().getRequest<RequestWithHeaders>();
    return headers[PRODUCT_KEY_HEADER.toLowerCase()] !== undefined ? this.contact.canActivate(context) : this.agent.canActivate(context);
  }
}

/** The actor `CallerGuard` authenticated. Only valid on a route protected by it: a guard that said yes has left an actor, and one that did not is a fault. */
export const Caller = createParamDecorator((_: unknown, context: ExecutionContext): AgentActorRef | ContactActor => {
  const request: unknown = context.switchToHttp().getRequest();
  const actor = agentActorOf(request) ?? contactActorOf(request);
  if (actor === undefined) throw new Error('Caller used on a route without CallerGuard');
  return actor;
});
