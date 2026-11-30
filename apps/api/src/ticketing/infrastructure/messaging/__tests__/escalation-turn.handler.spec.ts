import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { FollowEscalationTurn } from '../../../application/follow-escalation-turn.js';
import { EscalationTurnHandler } from '../escalation-turn.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b2';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000d1';
const LINKED = '00000000-0000-7000-8000-0000000000d2';
const REQUEST = '00000000-0000-7000-8000-0000000000e2';
const EVENT = '00000000-0000-7000-8000-0000000000f1';
const AT = new Date('2026-11-30T10:00:00.000Z');

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'Escalation',
  aggregateId: ESCALATION,
  aggregateVersion: 4,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: TEAM },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});
const requested = { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, LINKED], ownerTeamId: HELP_DESK, teamId: TEAM, level: 2, requestId: REQUEST };
const provided = { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, LINKED], teamId: TEAM, level: 2, requestId: REQUEST };

describe('EscalationTurnHandler (ADR-0125 §3: entering and leaving AWAITING_INFORMATION recomputes the turn of the linked tickets)', () => {
  let execute: ReturnType<typeof vi.fn>;
  let handler: EscalationTurnHandler;

  beforeEach(() => {
    execute = vi.fn().mockResolvedValue(Ok(undefined));
    handler = new EscalationTurnHandler({ execute } as unknown as FollowEscalationTurn);
  });

  it('has a stable inbox name and listens to the information requested and provided of an escalation (ADR-0055 §8)', () => {
    expect(handler.consumer).toBe('ticketing-escalation-turn');
    expect(handler.eventTypes).toEqual(['escalations.information-requested', 'escalations.information-provided']);
  });

  it.each([
    ['escalations.information-requested', requested],
    ['escalations.information-provided', provided],
  ])('follows the turn of every ticket of %s as the system, caused by the event', async (type, payload) => {
    await handler.handle(envelope(type, payload));
    expect(execute).toHaveBeenCalledWith({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'escalation-turn' }, ticketIds: [TICKET, LINKED], correlationId: 'corr', causationId: EVENT });
  });

  it('ignores any other event', async () => {
    await handler.handle(envelope('escalations.escalation-taken', { escalationId: ESCALATION }));
    expect(execute).not.toHaveBeenCalled();
  });

  it('fails for good, without echoing it, on a payload that breaks its contract', async () => {
    const broken = envelope('escalations.information-requested', { ticketIds: ['jane@acme.example.com'] });
    await expect(handler.handle(broken)).rejects.toThrow(PermanentHandlerError);
    await expect(handler.handle(broken)).rejects.not.toThrow(/jane/);
  });

  it('throws a stale write so that the dispatcher retries the event', async () => {
    execute.mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', TICKET)));
    await expect(handler.handle(envelope('escalations.information-provided', provided))).rejects.toThrow(ConcurrencyError);
  });
});
