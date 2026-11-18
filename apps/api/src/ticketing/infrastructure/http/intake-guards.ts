import { createParamDecorator, Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ContactAuthGuard, contactActorOf } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from '../../../contacts/infrastructure/http/widget-key.headers.js';
import { AgentAuthGuard, agentActorOf } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiKeyGuard, serviceActorOf } from '../../../identity/infrastructure/http/api-key.guard.js';
import { API_KEY_HEADER } from '../../../identity/infrastructure/http/api-key.header.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/** Where the guards of this file leave the actor of whichever mechanism authenticated the request. */
const TICKET_ACTOR_KEY = 'tasukeTicketActor';

interface RequestWithActors {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  [TICKET_ACTOR_KEY]?: ActorRef;
}

const requestOf = (context: ExecutionContext): RequestWithActors => context.switchToHttp().getRequest<RequestWithActors>();

/** Whether the request carries the header (Node lower-cases the names of the headers it receives). */
const carries = (request: RequestWithActors, header: string): boolean => request.headers[header.toLowerCase()] !== undefined;

/**
 * The actor a route that two kinds of caller share was authenticated as. Only valid on a route protected by one of the guards
 * of this file: they authenticate (golden rules 3, 9, 10) and the use cases authorize.
 */
export const ticketActorOf = (request: unknown): ActorRef => {
  const actor = (request as RequestWithActors)[TICKET_ACTOR_KEY];
  if (actor === undefined) throw new Error('TicketActor used on a route without ServiceOrContactGuard or ContactOrAgentGuard');
  return actor;
};

/** `@TicketActor()`: the authenticated actor of a route protected by `ServiceOrContactGuard` or `ContactOrAgentGuard`. */
export const TicketActor = createParamDecorator((_: unknown, context: ExecutionContext): ActorRef => ticketActorOf(requestOf(context)));

/**
 * Runs the guard that was chosen and, when it lets the request in, leaves the actor it authenticated under the key of this file. A
 * guard that says yes has left an actor: one that did not is a bug, and a route that went on without it would run a use case with
 * nobody to authorize, so it is a fault and never a request that passes.
 */
async function authenticateWith(guard: CanActivate, actorOf: (request: unknown) => ActorRef | undefined, context: ExecutionContext): Promise<boolean> {
  if (!(await guard.canActivate(context))) return false;
  const request = requestOf(context);
  const actor = actorOf(request);
  if (actor === undefined) throw new Error('The guard that authenticated the request left no actor');
  request[TICKET_ACTOR_KEY] = actor;
  return true;
}

/**
 * `POST /v1/tickets` is shared by a product's backend (an API key) and a customer (the token their product signed, with the
 * `product-key` of the widget). The credentials never get mixed: the key goes in `X-API-Key` and nothing else, the token in
 * `Authorization`, so the header that is present says which mechanism to ask. A request with `X-API-Key` is judged as a key (a key in
 * a browser is a leaked key, so `Origin` refuses it even when valid) and one without it as a customer. This only chooses: each guard
 * authenticates by itself, answers its own failures and leaves its own actor, and the use case authorizes.
 */
@Injectable()
export class ServiceOrContactGuard implements CanActivate {
  constructor(
    @Inject(ApiKeyGuard) private readonly service: ApiKeyGuard,
    @Inject(ContactAuthGuard) private readonly contact: ContactAuthGuard,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return carries(requestOf(context), API_KEY_HEADER) ? authenticateWith(this.service, serviceActorOf, context) : authenticateWith(this.contact, contactActorOf, context);
  }
}

/**
 * `GET /v1/tickets/:id` is shared by the customer who owns the ticket (their product's token + `product-key`) and the agents of the
 * product (a Tasuke access token). A request that names a product with `product-key` is a customer's; one without it is an agent's.
 * An agent token sent with a `product-key` is refused by the customer guard (its audience is `tasuke-api`, not `tasuke-contact`):
 * the two kinds of token are never interchangeable (golden rule 10).
 */
@Injectable()
export class ContactOrAgentGuard implements CanActivate {
  constructor(
    @Inject(ContactAuthGuard) private readonly contact: ContactAuthGuard,
    @Inject(AgentAuthGuard) private readonly agent: AgentAuthGuard,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    // ADR-0116 §2: a group's widget names its group with `group-key`: a customer's request too.
    const request = requestOf(context);
    const isCustomer = carries(request, PRODUCT_KEY_HEADER) || carries(request, GROUP_KEY_HEADER);
    return isCustomer ? authenticateWith(this.contact, contactActorOf, context) : authenticateWith(this.agent, agentActorOf, context);
  }
}
