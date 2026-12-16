import { ticketDependencyOriginSchema } from '@tasuke/contracts';
import { describe, expect, it, vi } from 'vitest';
import { Ok } from '../../../../shared/kernel/result.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import type { GetTicketDependencyOrigin } from '../../../application/get-ticket-dependency-origin.js';
import { InternalRequestsController } from '../internal-requests.controller.js';

const TICKET = '00000000-0000-7000-8000-0000000000d1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const actor = { type: 'AGENT' } as AgentActorRef;
const interlocutor = { agentId: AGENT, displayName: 'Ada Lovelace' };
const view = { number: 'IMP-214', productId: PRODUCT, productName: 'Implementaciones', interlocutor, ended: null, ticket: null };

const controllerAnswering = (origin: unknown) => {
  const execute = vi.fn().mockResolvedValue(Ok({ origin }));
  const controller = new InternalRequestsController({} as never, {} as never, {} as never, { execute } as unknown as GetTicketDependencyOrigin, {} as never);
  return { controller, execute };
};

describe('InternalRequestsController.dependencyOrigin (ADR-0110 §4, ADR-0154 §2, §7)', () => {
  it('answers how the origin ended as an ISO instant, and the answer matches the contract', async () => {
    const { controller, execute } = controllerAnswering({ ...view, ended: { state: 'SOLVED', at: new Date('2026-11-14T08:00:00.000Z') } });
    const answer = await controller.dependencyOrigin({ id: TICKET }, actor);
    expect(execute).toHaveBeenCalledWith({ actor, ticketId: TICKET });
    expect(answer.origin?.ended).toEqual({ state: 'SOLVED', at: '2026-11-14T08:00:00.000Z' });
    expect(ticketDependencyOriginSchema.parse(answer)).toEqual(answer);
  });

  it('keeps ended null while the origin has not ended, and the origin ticket hidden from a reader who cannot read it', async () => {
    const answer = await controllerAnswering(view).controller.dependencyOrigin({ id: TICKET }, actor);
    expect(answer).toEqual({ origin: view });
    expect(ticketDependencyOriginSchema.parse(answer)).toEqual(answer);
  });

  it('answers no origin for a ticket that no internal request opened', async () => {
    expect(await controllerAnswering(null).controller.dependencyOrigin({ id: TICKET }, actor)).toEqual({ origin: null });
  });
});
