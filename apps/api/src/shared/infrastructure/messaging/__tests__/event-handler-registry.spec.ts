import { describe, expect, it } from 'vitest';
import type { EventHandler } from '../../../application/event-handler.js';
import { DuplicateConsumerError, EventHandlerRegistry, RegistrySealedError } from '../event-handler-registry.js';

const handler = (consumer: string, eventTypes: EventHandler['eventTypes']): EventHandler => ({
  consumer,
  eventTypes,
  handle: () => Promise.resolve(),
});

describe('EventHandlerRegistry', () => {
  it('returns the handlers that react to a type, in registration order', () => {
    const registry = new EventHandlerRegistry();
    const audit = handler('audit', '*');
    const sla = handler('sla', ['ticketing.reply-delivered']);
    const other = handler('other', ['ticketing.ticket-opened']);
    registry.register(audit);
    registry.register(sla);
    registry.register(other);
    expect(registry.handlersFor('ticketing.reply-delivered')).toEqual([audit, sla]);
    expect(registry.handlersFor('ticketing.ticket-opened')).toEqual([audit, other]);
    expect(registry.handlersFor('unknown.type')).toEqual([audit]);
  });

  it('refuses two handlers with the same consumer name: they would share inbox keys', () => {
    const registry = new EventHandlerRegistry();
    registry.register(handler('audit', '*'));
    expect(() => registry.register(handler('audit', ['x']))).toThrow(DuplicateConsumerError);
  });

  it('refuses a handler registered after the registry was sealed, and keeps serving the registered ones', () => {
    const registry = new EventHandlerRegistry();
    const audit = handler('audit', '*');
    registry.register(audit);
    registry.seal();
    expect(() => registry.register(handler('late', '*'))).toThrow(RegistrySealedError);
    expect(registry.handlersFor('any.type')).toEqual([audit]);
    registry.seal(); // sealing twice is harmless: a dispatcher may be restarted
  });
});
