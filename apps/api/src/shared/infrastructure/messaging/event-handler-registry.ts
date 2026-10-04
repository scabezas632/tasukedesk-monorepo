import { handles } from '../../application/event-handler.js';
import type { EventHandler } from '../../application/event-handler.js';

export class DuplicateConsumerError extends Error {
  constructor(readonly consumer: string) {
    super(`An event handler named ${consumer} is already registered`);
    this.name = 'DuplicateConsumerError';
  }
}

/**
 * Local consumers of outbox events. Each context registers its handlers when its module initialises, before
 * the dispatcher starts (`onApplicationBootstrap` runs after every `onModuleInit`). Nest has no multi-provider,
 * so a registry is how contexts contribute handlers without the dispatcher importing them.
 */
export class EventHandlerRegistry {
  private readonly all: EventHandler[] = [];

  register(handler: EventHandler): void {
    if (this.all.some((existing) => existing.consumer === handler.consumer)) throw new DuplicateConsumerError(handler.consumer);
    this.all.push(handler);
  }

  handlersFor(type: string): readonly EventHandler[] {
    return this.all.filter((handler) => handles(handler, type));
  }
}
