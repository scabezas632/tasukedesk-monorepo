import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { RunEventRulesCommand } from '../../../application/run-event-rules.js';
import { workflowMigrationCorrelationOf } from '../../../../shared/kernel/workflow-migration.js';
import { AutomationEventRulesHandler, ticketTriggerIdOf } from '../automation-event-rules.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const EVENT = '00000000-0000-7000-8000-0000000000a9';
const OTHER = '00000000-0000-7000-8000-0000000000b9';
const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const NOTE = '00000000-0000-7000-8000-0000000000c1';

const envelope = (type: string, payload: Record<string, unknown>, overrides: Partial<EventEnvelope> = {}): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-10-24T12:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 2,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: OTHER },
  correlationId: OTHER,
  causationId: OTHER,
  payload,
  ...overrides,
});

const handled = async (event: EventEnvelope): Promise<RunEventRulesCommand[]> => {
  const calls: RunEventRulesCommand[] = [];
  await new AutomationEventRulesHandler({ execute: (command) => Promise.resolve(void calls.push(command)) }).handle(event);
  return calls;
};

describe('AutomationEventRulesHandler (ADR-0085 §1: the events of a ticket the rules by event run on)', () => {
  it.each([
    ['ticketing.ticket-opened', { ticketId: TICKET, productId: PRODUCT }, 'TICKET_CREATED'],
    ['ticketing.customer-message-added', { ticketId: TICKET, productId: PRODUCT, visibility: 'PUBLIC' }, 'CUSTOMER_REPLIED'],
    ['ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, 'STATUS_CHANGED'],
    ['ticketing.ticket-reopened', { ticketId: TICKET, productId: PRODUCT }, 'STATUS_CHANGED'],
    ['ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT }, 'ASSIGNEE_CHANGED'],
    ['ticketing.ticket-unassigned', { ticketId: TICKET, productId: PRODUCT }, 'ASSIGNEE_CHANGED'],
    ['ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT }, 'PRIORITY_CHANGED'],
    ['ticketing.ticket-topic-changed', { ticketId: TICKET, productId: PRODUCT }, 'TOPIC_CHANGED'],
    ['ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT }, 'SLA_BREACHED'],
    ['ticketing.escalation-window-opened', { ticketId: TICKET, productId: PRODUCT, escalationId: OTHER }, 'ESCALATION_CREATED'],
    // ADR-0118 §13 (Q6): «Campos modificados», on every change of the ticket's custom field values, by an agent or by the customer.
    ['ticketing.ticket-custom-fields-changed', { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: OTHER, key: 'project', from: null, to: { value: 'obra-1' } }] }, 'CUSTOM_FIELDS_CHANGED'],
  ])('runs the rules of %s as %s', async (type, payload, event) => {
    expect(await handled(envelope(type, payload))).toEqual([{ tenantId: TEST_TENANT_ID, event, ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT }]);
  });

  it('runs nothing for a ticket without a product (in triage): it has no rules', async () => {
    expect(await handled(envelope('ticketing.ticket-opened', { ticketId: TICKET, productId: null }, { productId: null }))).toEqual([]);
    expect(await handled(envelope('ticketing.customer-message-added', { ticketId: TICKET, productId: null }, { productId: null }))).toEqual([]);
  });

  it('never runs on what an automation did, nor on what the system did in the chain of an automation (no chaining, §4)', async () => {
    expect(await handled(envelope('ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT }, { actor: { type: 'AUTOMATION', id: OTHER } }))).toEqual([]);
    expect(await handled(envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, { actor: { type: 'SYSTEM', id: 'escalation-sync' }, correlationId: `automation:${OTHER}` }))).toEqual([]);
  });

  // ADR-0142 §6: «No disparan reglas»: a pass over hundreds of tickets must not send hundreds of notices. The rules by time keep following it (the rearm handler).
  it('never runs on the changes a pass of tickets to the current workflow made, nor on any event in its chain', async () => {
    const pass = { actor: { type: 'SYSTEM', id: 'workflow-migration' }, correlationId: workflowMigrationCorrelationOf(OTHER) } satisfies Partial<EventEnvelope>;
    expect(await handled(envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, pass))).toEqual([]);
    expect(await handled(envelope('ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT }, pass))).toEqual([]);
  });

  it('still runs on a change of status that has nothing to do with a pass, whatever its correlation looks like', async () => {
    expect(await handled(envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, { correlationId: `workflow-migration-notes:${OTHER}` }))).toHaveLength(1);
  });

  it('runs on what the system did on its own, such as the automatic status of the conversation', async () => {
    expect(await handled(envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, { actor: { type: 'SYSTEM', id: 'reply-delivered-effects' } }))).toHaveLength(1);
  });

  // ADR-0095 section 6: a moved ticket runs the destination's «ticket creado por un movimiento», never «ticket creado» (the customer wrote nothing new).
  it('runs the rules of a move as TICKET_CREATED_BY_MOVE on the new ticket, and no «ticket creado» rule on its ticket-opened', async () => {
    const moved = { fromTicketId: OTHER, toTicketId: TICKET, fromProductId: ORIGIN_PRODUCT, toProductId: PRODUCT, fromNoteId: NOTE, toNoteId: EVENT };
    expect(await handled(envelope('ticketing.ticket-moved-to-product', moved))).toEqual([{ tenantId: TEST_TENANT_ID, event: 'TICKET_CREATED_BY_MOVE', ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT }]);
    expect(await handled(envelope('ticketing.ticket-opened', { ticketId: TICKET, productId: PRODUCT, originKind: 'MOVE', originTicketId: OTHER, originMessageId: null }))).toEqual([]);
  });

  // ADR-0095 section 10: a split from another product runs «ticket creado por una división desde otro producto» instead of «ticket creado».
  it('runs a split from another product as TICKET_CREATED_BY_SPLIT_TO_PRODUCT, and a split within the product as TICKET_CREATED', async () => {
    const split = { ticketId: TICKET, productId: PRODUCT, originKind: 'SPLIT', originTicketId: OTHER, originMessageId: NOTE };
    expect(await handled(envelope('ticketing.ticket-opened', { ...split, originProductId: ORIGIN_PRODUCT }))).toEqual([
      { tenantId: TEST_TENANT_ID, event: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT', ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT },
    ]);
    expect((await handled(envelope('ticketing.ticket-opened', split))).map((command) => command.event)).toEqual(['TICKET_CREATED']);
    expect((await handled(envelope('ticketing.ticket-opened', { ...split, originProductId: PRODUCT }))).map((command) => command.event)).toEqual(['TICKET_CREATED']);
  });

  it('refuses a move without the new ticket for good: its contract has one', async () => {
    await expect(handled(envelope('ticketing.ticket-moved-to-product', { fromTicketId: OTHER }))).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('listens to no imported ticket: an import records its own event, never ticket-opened', () => {
    expect(new AutomationEventRulesHandler({ execute: () => Promise.resolve() }).eventTypes).not.toContain('ticketing.ticket-imported');
  });

  // ADR-0149 §1: «Se deriva a un equipo», each time a ticket reaches a team, with that team.
  describe('«Se deriva a un equipo» (ADR-0149 §1)', () => {
    const TECH = '00000000-0000-7000-8000-0000000000b7';
    const SECOND = '00000000-0000-7000-8000-0000000000a2';
    const ESCALATION = '00000000-0000-7000-8000-0000000000e5';
    const fromEscalation = (type: string, payload: Record<string, unknown>): EventEnvelope => envelope(type, payload, { aggregateType: 'Escalation', aggregateId: ESCALATION });
    const reached = (ticketId: string) => ({ tenantId: TEST_TENANT_ID, event: 'ESCALATED_TO_TEAM', ticketId, productId: PRODUCT, triggerEventId: ticketTriggerIdOf(EVENT, ticketId), escalationTeamId: TECH });

    it('runs the rules once for each ticket of an opened escalation, with its team', async () => {
      const opened = fromEscalation('escalations.escalation-opened', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, SECOND], ownerTeamId: OTHER, teamId: TECH, level: 2 });
      expect(await handled(opened)).toEqual([reached(TICKET), reached(SECOND)]);
    });

    // Review R3-001: a rule derives the keys of its notes and notices from the trigger id, so two tickets of one event must never share one.
    it('gives each ticket of one event its own trigger id, the same on every delivery and with the instant of the event', async () => {
      const event = '019b2c4e-1f00-7a3c-8d11-00000000e001';
      const opened = { ...fromEscalation('escalations.escalation-opened', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, SECOND], ownerTeamId: OTHER, teamId: TECH, level: 2 }), id: event };
      const ids = (await handled(opened)).map((command) => command.triggerEventId);
      expect(new Set(ids).size).toBe(2);
      for (const id of ids) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(id.replaceAll('-', '').slice(0, 12)).toBe(event.replaceAll('-', '').slice(0, 12));
        expect(id).not.toBe(event);
      }
      expect((await handled(opened)).map((command) => command.triggerEventId)).toEqual(ids);
    });

    it('runs them once for a ticket an escalation names twice', async () => {
      const opened = fromEscalation('escalations.escalation-opened', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, TICKET.toUpperCase(), SECOND], ownerTeamId: OTHER, teamId: TECH, level: 2 });
      expect(await handled(opened)).toEqual([reached(TICKET), reached(SECOND)]);
    });

    it('runs them for each ticket of an escalation redirected to another team, with the new team', async () => {
      const redirected = fromEscalation('escalations.escalation-redirected', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], fromTeamId: OTHER, teamId: TECH, level: 2, redirectCount: 1 });
      expect(await handled(redirected)).toEqual([reached(TICKET)]);
    });

    it('runs them for a ticket linked to an open escalation, with the team of its current leg', async () => {
      const linked = fromEscalation('escalations.ticket-linked', { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: ESCALATION, teamId: TECH });
      expect(await handled(linked)).toEqual([reached(TICKET)]);
    });

    it('keeps running «Se crea una derivación» once per escalation window, without a team', async () => {
      const window = envelope('ticketing.escalation-window-opened', { ticketId: TICKET, productId: PRODUCT, escalationId: ESCALATION });
      expect(await handled(window)).toEqual([{ tenantId: TEST_TENANT_ID, event: 'ESCALATION_CREATED', ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT }]);
    });

    it('listens to no other event of an escalation: taking, resolving or a note reach no team', () => {
      const { eventTypes } = new AutomationEventRulesHandler({ execute: () => Promise.resolve() });
      expect(eventTypes).toEqual(expect.arrayContaining(['escalations.escalation-opened', 'escalations.escalation-redirected', 'escalations.ticket-linked']));
      for (const type of ['escalations.escalation-taken', 'escalations.escalation-resolved', 'escalations.note-added', 'escalations.ticket-unlinked']) expect(eventTypes).not.toContain(type);
    });

    it('refuses for good an escalation event without a team or a ticket: its contract has them', async () => {
      await expect(handled(fromEscalation('escalations.escalation-opened', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [], teamId: TECH, level: 2 }))).rejects.toBeInstanceOf(PermanentHandlerError);
      await expect(handled(fromEscalation('escalations.ticket-linked', { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: ESCALATION }))).rejects.toBeInstanceOf(PermanentHandlerError);
    });
  });

  // ADR-0151 §1: «Se abre una solicitud interna», on the origin ticket and in its product, with the product the request went to.
  describe('«Se abre una solicitud interna» (ADR-0151 §1)', () => {
    const IT_PRODUCT = '00000000-0000-7000-8000-0000000000ac';
    const DEPENDENT = '00000000-0000-7000-8000-0000000000a3';
    const DEPENDENCY = '00000000-0000-7000-8000-0000000000e6';
    const opened = (payload: Record<string, unknown>): EventEnvelope => envelope('ticketing.internal-request-opened', payload, { aggregateType: 'TicketDependency', aggregateId: DEPENDENCY });
    const payload = { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: DEPENDENT, dependentProductId: IT_PRODUCT };

    it('runs the rules of the origin ticket\'s product on the origin ticket, with the product the request went to', async () => {
      expect(await handled(opened(payload))).toEqual([{ tenantId: TEST_TENANT_ID, event: 'INTERNAL_REQUEST_OPENED', ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT, internalRequestProductId: IT_PRODUCT }]);
    });

    it('takes the product from the request, not from the envelope: the origin ticket\'s rules run even if the envelope named the other product', async () => {
      const [command] = await handled({ ...opened(payload), productId: IT_PRODUCT });
      expect(command).toMatchObject({ ticketId: TICKET, productId: PRODUCT, internalRequestProductId: IT_PRODUCT });
    });

    it('names the ids in canonical form', async () => {
      const [command] = await handled(opened({ ...payload, originTicketId: TICKET.toUpperCase(), dependentProductId: IT_PRODUCT.toUpperCase() }));
      expect(command).toMatchObject({ ticketId: TICKET, internalRequestProductId: IT_PRODUCT });
    });

    it('listens to it, and to no other event of a dependency: resolving or reopening it opens no request', () => {
      const { eventTypes } = new AutomationEventRulesHandler({ execute: () => Promise.resolve() });
      expect(eventTypes).toContain('ticketing.internal-request-opened');
      for (const type of ['ticketing.ticket-dependency-resolved', 'ticketing.ticket-dependency-reopened']) expect(eventTypes).not.toContain(type);
    });

    it('runs nothing on what an automation did', async () => {
      expect(await handled({ ...opened(payload), actor: { type: 'AUTOMATION', id: OTHER } })).toEqual([]);
    });

    it.each([
      ['no origin ticket', { ...payload, originTicketId: undefined }],
      ['no origin product', { ...payload, originProductId: undefined }],
      ['no product it went to', { ...payload, dependentProductId: undefined }],
      ['a product that is not an id', { ...payload, dependentProductId: 'TI' }],
    ])('refuses for good a request event with %s: its contract has both', async (_, broken) => {
      await expect(handled(opened(broken))).rejects.toBeInstanceOf(PermanentHandlerError);
    });
  });

  // ADR-0154 §3: «Termina el ticket de origen», on the dependent ticket and in ITS product (not the envelope's, which is the origin's), in every state.
  describe('«Termina el ticket de origen» (ADR-0154 §3)', () => {
    const DEPENDENT_PRODUCT = '00000000-0000-7000-8000-0000000000ac';
    const DEPENDENT = '00000000-0000-7000-8000-0000000000a3';
    const DEPENDENCY = '00000000-0000-7000-8000-0000000000e6';
    const ended = (payload: Record<string, unknown>, overrides: Partial<EventEnvelope> = {}): EventEnvelope =>
      envelope('ticketing.origin-ticket-ended', payload, { aggregateType: 'TicketDependency', aggregateId: DEPENDENCY, actor: { type: 'SYSTEM', id: 'origin-follower' }, ...overrides });
    const payload = {
      originTicketId: TICKET,
      originProductId: PRODUCT,
      dependentTicketId: DEPENDENT,
      dependentProductId: DEPENDENT_PRODUCT,
      state: 'SOLVED',
      first: true,
      endedBy: { type: 'AGENT', id: OTHER },
    };

    it("runs the rules of the dependent ticket's product on the dependent ticket, not on the origin's", async () => {
      expect(await handled(ended(payload))).toEqual([{ tenantId: TEST_TENANT_ID, event: 'ORIGIN_TICKET_ENDED', ticketId: DEPENDENT, productId: DEPENDENT_PRODUCT, triggerEventId: EVENT, originState: 'SOLVED' }]);
    });

    it.each(['SOLVED', 'CLOSED', 'DISCARDED'])('runs when the origin ended %s, with that state', async (state) => {
      const [command] = await handled(ended({ ...payload, state }));
      expect(command).toMatchObject({ event: 'ORIGIN_TICKET_ENDED', originState: state });
    });

    it('runs again when it is not the first end (SOLVED, then CLOSED)', async () => {
      expect(await handled(ended({ ...payload, state: 'CLOSED', first: false }))).toHaveLength(1);
    });

    it('names the ids in canonical form', async () => {
      const [command] = await handled(ended({ ...payload, dependentTicketId: DEPENDENT.toUpperCase(), dependentProductId: DEPENDENT_PRODUCT.toUpperCase() }));
      expect(command).toMatchObject({ ticketId: DEPENDENT, productId: DEPENDENT_PRODUCT });
    });

    // The exception to «sin encadenar» (ADR-0085 §4): an automation that ended the origin ticket still runs the rules of the dependent ticket.
    it.each<[string, Record<string, unknown>, Partial<EventEnvelope>]>([
      ['ended by an automation', { endedBy: { type: 'AUTOMATION', id: OTHER } }, {}],
      ['in the chain of an automation (its correlation)', {}, { correlationId: `automation:${OTHER}` }],
      ['by the actor AUTOMATION of the envelope', {}, { actor: { type: 'AUTOMATION', id: OTHER } }],
    ])('still runs when the origin was %s', async (_, more, overrides) => {
      expect(await handled(ended({ ...payload, ...more }, overrides))).toHaveLength(1);
    });

    it('still skips what a pass of tickets to the current workflow caused', async () => {
      expect(await handled(ended(payload, { correlationId: workflowMigrationCorrelationOf(OTHER) }))).toEqual([]);
    });

    it('listens to it, and not to the reopening of the origin ticket', () => {
      const { eventTypes } = new AutomationEventRulesHandler({ execute: () => Promise.resolve() });
      expect(eventTypes).toContain('ticketing.origin-ticket-ended');
      expect(eventTypes).not.toContain('ticketing.origin-ticket-reopened');
    });

    it.each([
      ['no dependent ticket', { ...payload, dependentTicketId: undefined }],
      ['no dependent product', { ...payload, dependentProductId: undefined }],
      ['no state', { ...payload, state: undefined }],
      ['a state that is not one', { ...payload, state: 'OPEN' }],
    ])('refuses for good an end event with %s: its contract has all of them', async (_, broken) => {
      await expect(handled(ended(broken))).rejects.toBeInstanceOf(PermanentHandlerError);
    });
  });

  // The other events keep skipping what an automation caused: only the origin's end is the exception.
  it('keeps skipping the internal request an automation opened (ADR-0151 is not the exception)', async () => {
    const opened = envelope('ticketing.internal-request-opened', { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER, dependentProductId: ORIGIN_PRODUCT }, { correlationId: `automation:${OTHER}` });
    expect(await handled(opened)).toEqual([]);
  });
});
