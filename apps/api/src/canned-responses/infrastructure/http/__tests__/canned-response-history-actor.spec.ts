import { describe, expect, it } from 'vitest';
import { historyActorOf } from '../canned-responses.controller.js';

/** The `/v1` history of a reply names only agents, contacts, services and the system: an actor that never changes a reply reads as the system. */
describe('historyActorOf', () => {
  it('keeps an agent, a contact, a service and the system as they are', () => {
    for (const type of ['AGENT', 'CONTACT', 'SERVICE', 'SYSTEM'] as const) expect(historyActorOf({ type, id: 'id-1' })).toEqual({ type, id: 'id-1' });
  });

  it('reads a rule (ADR-0085) and an integration (ADR-0125) as the system, without widening the contract', () => {
    expect(historyActorOf({ type: 'AUTOMATION', id: 'rule-1' })).toEqual({ type: 'SYSTEM', id: 'rule-1' });
    expect(historyActorOf({ type: 'INTEGRATION', id: 'connection-1' })).toEqual({ type: 'SYSTEM', id: 'connection-1' });
  });
});
