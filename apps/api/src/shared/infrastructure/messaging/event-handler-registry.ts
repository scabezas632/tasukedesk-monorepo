import { handles } from '../../application/event-handler.js';
import type { EventHandler } from '../../application/event-handler.js';

export class DuplicateConsumerError extends Error {
  constructor(readonly consumer: string) {
    super(`An event handler named ${consumer} is already registered`);
    this.name = 'DuplicateConsumerError';
  }
}

export class RegistrySealedError extends Error {
  constructor(readonly consumer: string) {
    super(`The event dispatcher already started: handler ${consumer} was registered too late and would miss events`);
    this.name = 'RegistrySealedError';
  }
}

/**
 * Local consumers of outbox events. Each context registers its handlers when its module initialises, before
 * the dispatcher starts (`onApplicationBootstrap` runs after every `onModuleInit`). Nest has no multi-provider,
 * so a registry is how contexts contribute handlers without the dispatcher importing them. The dispatcher
 * seals it when it starts, so a late registration fails the boot loudly instead of silently missing events.
 */
export class EventHandlerRegistry {
  private readonly all: EventHandler[] = [];
  private sealed = false;

  register(handler: EventHandler): void {
    if (this.sealed) throw new RegistrySealedError(handler.consumer);
    if (this.all.some((existing) => existing.consumer === handler.consumer)) throw new DuplicateConsumerError(handler.consumer);
    this.all.push(handler);
  }

  /** No further registrations. Idempotent. */
  seal(): void {
    this.sealed = true;
  }

  handlersFor(type: string): readonly EventHandler[] {
    return this.all.filter((handler) => handles(handler, type));
  }
}
