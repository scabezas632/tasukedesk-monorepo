import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { LinearWebhookEvent, LinearWebhookKind } from './linear-webhook-events.js';

/** The delivery an event came in, in the organization its workspace resolved to. */
export interface LinearWebhookContext {
  readonly tenantId: TenantId;
  readonly deliveryId: string;
  /** The workspace of the delivery: a handler acts only while the organization is still connected to it. */
  readonly workspaceId: string;
  /** When Tasuke took the delivery in: a connection made after it is not the one the delivery speaks of. */
  readonly receivedAt: Date;
}

/** `DONE`: nothing is left to do (also when nothing was to be done). `RETRY`: try again later (at `at` when known); the scheduler bounds the attempts. */
export type LinearWebhookOutcome = { readonly kind: 'DONE' } | { readonly kind: 'RETRY'; readonly at?: Date };

/** Hands the event of one accepted delivery to the work of its kind (ADR-0124 §7): what the task handler calls; `LinearWebhookRouter` implements it. */
export interface LinearWebhookDispatcher {
  route(event: LinearWebhookEvent, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome>;
}

/** The handler of one kind of event: the revocation of the app here; the comments (ADR-0124 §3, T6) and the issues' statuses (§6, T7) next. */
export interface LinearWebhookKindHandler<K extends LinearWebhookKind> {
  readonly kind: K;
  handle(event: Extract<LinearWebhookEvent, { readonly kind: K }>, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome>;
}

/** Any one of them, whatever its kind. */
export type AnyLinearWebhookKindHandler = { [K in LinearWebhookKind]: LinearWebhookKindHandler<K> }[LinearWebhookKind];

/** The one `DONE` outcome, shared by the router and the handlers of each kind. */
export const LINEAR_WEBHOOK_DONE: LinearWebhookOutcome = { kind: 'DONE' };

/** Routes an event to the one handler of its kind; a kind without a handler is done. Two handlers of one kind are a wiring bug, refused at once. */
export class LinearWebhookRouter implements LinearWebhookDispatcher {
  private readonly handlers = new Map<LinearWebhookKind, AnyLinearWebhookKindHandler>();

  constructor(handlers: readonly AnyLinearWebhookKindHandler[]) {
    for (const handler of handlers) {
      if (this.handlers.has(handler.kind)) throw new Error(`Two Linear webhook handlers of the kind ${handler.kind}`);
      this.handlers.set(handler.kind, handler);
    }
  }

  async route(event: LinearWebhookEvent, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    const handler = this.handlers.get(event.kind);
    if (handler === undefined) return LINEAR_WEBHOOK_DONE;
    // The map holds each handler under its own kind, so the event is of the handler's kind.
    return handler.handle(event as never, ctx);
  }
}
