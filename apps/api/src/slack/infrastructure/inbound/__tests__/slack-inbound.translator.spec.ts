import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemorySlackChannelBindings } from '../../../../../test/in-memory/in-memory-slack-channel-bindings.js';
import { InMemorySlackNoteEchoes } from '../../../../../test/in-memory/in-memory-slack-note-echoes.js';
import { InMemorySlackThreads } from '../../../../../test/in-memory/in-memory-slack-threads.js';
import { FROZEN_AT } from '../../../../../test/support/frozen-data.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { EscalationTransitionNotAllowedError } from '../../../../escalations/domain/escalation.errors.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { ChannelAudiences, SlackAudience, SlackBlock } from '../../../application/ports/slack-threads.js';
import { actionValueOf, SlackAction, SlackHomeAction, SlackHomeModal, SlackView } from '../slack-actions.js';
import { slackInboundCopyOf } from '../slack-inbound-copy.js';
import type { InboundEnvelope } from '../slack-inbound-payloads.js';
import type { EphemeralTarget, OpenedView, SlackActors, SlackResponder, ViewUpdateOutcome } from '../slack-inbound-ports.js';
import type { HomeInbound } from '../slack-home-interactions.js';
import { SlackInboundTranslator } from '../slack-inbound.translator.js';
import { REPLY_MAX } from '../slack-modals.js';
import { escapeMarkdownText } from '@tasuke/contracts/message-markdown';
import { checkMarkdownBody, MAX_MARKDOWN_BODY, plainTextOf } from '../../../../shared/kernel/message-body.js';

const NOW = new Date('2026-10-13T12:00:00.000Z');
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const OTHER_SPECIALISTS = '00000000-0000-7000-8000-0000000000b3';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const REPLY = '00000000-0000-7000-8000-0000000000d9';
const NOTE = '00000000-0000-7000-8000-0000000000d1';
const ESCALATION_NOTE = '00000000-0000-7000-8000-0000000000d2';
const TEAM_TS = '1760000000.000002';
const STATUS_OPEN = '00000000-0000-7000-8000-0000000000f1';
const STATUS_WAITING = '00000000-0000-7000-8000-0000000000f2';
const STATUS_SOLVED = '00000000-0000-7000-8000-0000000000f3';
const STATUS_ARCHIVED = '00000000-0000-7000-8000-0000000000f4';
const PARENT_TS = '1760000000.000001';
const copy = slackInboundCopyOf('es');

const agent = (agentId: string, teamIds: readonly string[]): AgentActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });
const ADA = agent('00000000-0000-7000-8000-0000000000a9', [HELP_DESK]);
const GRACE = agent('00000000-0000-7000-8000-0000000000a8', [SPECIALISTS]);

class Refused extends DomainError {
  constructor(readonly code: string) {
    super('refused');
  }
}

/** A use case that records what it was asked and answers what the test set. */
class Recorded<C, T> {
  readonly calls: C[] = [];
  next: Result<T, DomainError>;
  constructor(ok: T) {
    this.next = Ok(ok);
  }
  refuse(code: string): void {
    this.next = Err(new Refused(code));
  }
  execute = (command: C): Promise<never> => {
    this.calls.push(command);
    return Promise.resolve(this.next as never);
  };
}

class FakeResponder implements SlackResponder {
  readonly ephemerals: Array<{ readonly to: EphemeralTarget; readonly text: string; readonly blocks?: readonly SlackBlock[] }> = [];
  readonly views: Array<{ readonly triggerId: string; readonly view: SlackBlock }> = [];
  /** What reached Slack, in order: `view` or `ephemeral`. */
  readonly order: string[] = [];
  /** Slack refuses to open a view (an expired trigger id). */
  viewsFail = false;
  ephemeral(to: EphemeralTarget, message: { readonly text: string; readonly blocks?: readonly SlackBlock[] }): Promise<void> {
    this.ephemerals.push({ to, ...message });
    this.order.push('ephemeral');
    return Promise.resolve();
  }
  openView(triggerId: string, view: SlackBlock): Promise<OpenedView> {
    if (this.viewsFail) return Promise.resolve({ opened: false });
    this.views.push({ triggerId, view });
    this.order.push('view');
    return Promise.resolve({ opened: true, viewId: `V${this.views.length}`, hash: undefined });
  }
  updateView(): Promise<ViewUpdateOutcome> {
    return Promise.resolve('UPDATED');
  }
  /** The texts said, in order. */
  said(): string[] {
    return this.ephemerals.map((said) => said.text);
  }
}

class FakeActors implements SlackActors {
  readonly agents = new Map<string, AgentActorRef>([
    ['U0ADA', ADA],
    ['U0GRACE', GRACE],
  ]);
  actorOf(slackUserId: string): Promise<AgentActorRef | undefined> {
    return Promise.resolve(this.agents.get(slackUserId));
  }
}

class FakeAudiences implements ChannelAudiences {
  readonly external = new Set<string>();
  unknown = false;
  audienceOf(channelId: string): Promise<SlackAudience | undefined> {
    if (this.unknown) return Promise.resolve(undefined);
    return Promise.resolve(this.external.has(channelId) ? 'EXTERNAL' : 'INTERNAL');
  }
}

const agentView = (overrides: Record<string, unknown> = {}) => ({
  viewer: 'AGENT',
  id: TICKET,
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  statusId: STATUS_OPEN,
  workflowVersion: 3,
  contact: { contactId: 'c', displayName: 'Jane Customer', companyId: null },
  ...overrides,
});

const useCasesOf = () => ({
  addNote: new Recorded({ messageId: NOTE }),
  assign: new Recorded({ assigneeId: ADA.agentId }),
  transition: new Recorded({ statusId: STATUS_WAITING, statusCategory: 'WAITING_CUSTOMER' }),
  reply: new Recorded({ messageId: REPLY, sendAt: new Date(NOW.getTime() + 10_000) }),
  cancelReply: new Recorded({ messageId: REPLY, body: 'Hola Jane, ya está resuelto.', bodyFormat: 'MARKDOWN', attachments: [] }),
  sendReplyNow: new Recorded({ messageId: REPLY, sendAt: NOW }),
  getTicket: new Recorded<unknown, unknown>(agentView()),
  escalate: new Recorded({ escalationId: ESCALATION }),
  listEscalations: new Recorded<unknown, unknown>([{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'PENDING' }]),
  takeEscalation: new Recorded({ escalationId: ESCALATION, state: 'IN_PROGRESS' }),
  requestInformation: new Recorded({ escalationId: ESCALATION, state: 'AWAITING_INFORMATION', requestId: 'r' }),
  returnEscalation: new Recorded({ escalationId: ESCALATION, state: 'RETURNED' }),
  redirectEscalation: new Recorded({ escalationId: ESCALATION, state: 'PENDING' }),
  addEscalationNote: new Recorded({ escalationId: ESCALATION, noteId: ESCALATION_NOTE }),
  provideInformation: new Recorded({ escalationId: ESCALATION, state: 'IN_PROGRESS' }),
  listTeams: new Recorded<unknown, unknown>({
    items: [
      { id: HELP_DESK, name: 'Mesa de ayuda', level: 1 },
      { id: SPECIALISTS, name: 'Facturación', level: 2 },
      { id: OTHER_SPECIALISTS, name: 'Tecnología', level: 3 },
    ],
    nextCursor: null,
  }),
  workflowVersion: new Recorded<unknown, unknown>({
    transitions: [
      { fromStatusId: STATUS_OPEN, toStatusId: STATUS_WAITING },
      { fromStatusId: STATUS_OPEN, toStatusId: STATUS_SOLVED },
      { fromStatusId: STATUS_OPEN, toStatusId: STATUS_ARCHIVED },
      { fromStatusId: STATUS_WAITING, toStatusId: STATUS_OPEN },
    ],
  }),
  statusCatalog: new Recorded<unknown, unknown>({
    statuses: [
      { id: STATUS_OPEN, name: 'En progreso', archived: false },
      { id: STATUS_WAITING, name: 'Esperando al cliente', archived: false },
      { id: STATUS_SOLVED, name: 'Resuelto', archived: false },
      { id: STATUS_ARCHIVED, name: 'Viejo', archived: true },
    ],
  }),
});

const message = (overrides: Partial<Extract<InboundEnvelope, { kind: 'THREAD_MESSAGE' }>> = {}): InboundEnvelope => ({
  kind: 'THREAD_MESSAGE',
  userId: 'U0ADA',
  channelId: 'C0SUPPORT',
  threadTs: PARENT_TS,
  text: 'Revisé el cobro: <https://billing.example/1|factura> &amp; listo',
  files: 0,
  ...overrides,
});
const press = (action: SlackAction, overrides: Partial<Extract<InboundEnvelope, { kind: 'ACTION' }>> = {}): InboundEnvelope => ({
  kind: 'ACTION',
  userId: 'U0ADA',
  triggerId: 'trigger-1',
  channelId: 'C0SUPPORT',
  threadTs: PARENT_TS,
  action,
  value: { ticketId: TICKET },
  ...overrides,
});
const submit = (view: SlackView, values: Record<string, string>, context: Record<string, unknown> = {}, labels: Record<string, string> = {}): InboundEnvelope => ({
  kind: 'SUBMISSION',
  userId: 'U0ADA',
  view,
  context: { ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: PARENT_TS, ...context },
  values,
  labels,
});
const viewOf = (responder: FakeResponder, index = 0) => responder.views[index]?.view as { callback_id: string; private_metadata: string; blocks: Array<Record<string, unknown>> };
const optionsOf = (view: ReturnType<typeof viewOf>, blockId: string) =>
  ((view.blocks.find((block) => block['block_id'] === blockId)?.['element'] as { options: Array<{ value: string; text: { text: string } }> }).options ?? []).map((option) => [option.value, option.text.text]);

/** SP-19 (ADR-0054 §5 and §6, ADR-0055 §7): what comes in from Slack becomes a use case's command with the mapped agent, and nothing else. */
describe('translating what comes in from Slack', () => {
  let useCases: ReturnType<typeof useCasesOf>;
  let responder: FakeResponder;
  let actors: FakeActors;
  let audiences: FakeAudiences;
  let threads: InMemorySlackThreads;
  let echoes: InMemorySlackNoteEchoes;
  let bindings: InMemorySlackChannelBindings;
  let logger: FakeAppLogger;
  let translator: SlackInboundTranslator;
  let homes: HomeInbound[];

  beforeEach(async () => {
    homes = [];
    useCases = useCasesOf();
    responder = new FakeResponder();
    actors = new FakeActors();
    audiences = new FakeAudiences();
    threads = new InMemorySlackThreads();
    echoes = new InMemorySlackNoteEchoes();
    logger = new FakeAppLogger();
    bindings = new InMemorySlackChannelBindings();
    await bindings.put({ key: `TEAM:${SPECIALISTS}`, channelId: 'G0SPECIALISTS', channelName: 'facturacion', external: false, updatedAt: NOW });
    await bindings.put({ key: `PRODUCT:${PRODUCT}`, channelId: 'C0SUPPORT', channelName: 'soporte', external: false, updatedAt: NOW });
    const home = { handle: (inbound: HomeInbound) => (homes.push(inbound), Promise.resolve()) };
    translator = new SlackInboundTranslator({ useCases, actors, audiences, threads, bindings, echoes, responder, copy, clock: new FakeClock(NOW), logger, home });
    await threads.claim(TICKET, 'C0SUPPORT', 'task', NOW);
    await threads.complete(TICKET, 'C0SUPPORT', 'task', PARENT_TS, NOW);
  });

  describe('a Slack user who maps to no agent (golden rule 3)', () => {
    it.each([
      ['a message in a thread', message({ userId: 'U0NOBODY' })],
      ['a button', press(SlackAction.TAKE_TICKET, { userId: 'U0NOBODY' })],
      ['a modal', { ...submit(SlackView.ESCALATE, { team: SPECIALISTS, reason: 'r', summary: 's' }), userId: 'U0NOBODY' }],
    ])('is told so in an ephemeral message after %s, and nothing is executed', async (_, inbound) => {
      await translator.handle(inbound);

      expect(responder.ephemerals).toEqual([{ to: { channelId: 'C0SUPPORT', userId: 'U0NOBODY', threadTs: PARENT_TS }, text: copy.unmapped }]);
      expect(Object.values(useCases).every((useCase) => useCase.calls.length === 0)).toBe(true);
      expect(logger.warnings.map((warning) => warning.event)).toEqual(['slack_actor_unmapped']);
    });
  });

  describe('a message in a ticket\'s thread', () => {
    it('becomes an internal note of the ticket by the mapped agent, in plain text, and is not mirrored back into its channel', async () => {
      await translator.handle(message());

      expect(useCases.addNote.calls).toEqual([{ actor: ADA, ticketId: TICKET, body: 'Revisé el cobro: factura (https://billing.example/1) & listo', bodyFormat: 'PLAIN' }]);
      expect(await echoes.cameFrom(NOTE, 'C0SUPPORT')).toBe(true);
      expect(responder.ephemerals).toEqual([]);
    });

    it('is ignored outside a ticket\'s thread: another thread, or a channel without one', async () => {
      await translator.handle(message({ threadTs: '1760000000.999999' }));
      await translator.handle(message({ channelId: 'C0RANDOM' }));

      expect(useCases.addNote.calls).toEqual([]);
      expect(responder.ephemerals).toEqual([]);
    });

    it('keeps the text of a message with files, marks that they were not imported, and tells the agent', async () => {
      await translator.handle(message({ text: 'Adjunto la captura', files: 2 }));

      expect(useCases.addNote.calls[0]).toMatchObject({ body: `Adjunto la captura\n\n${copy.attachmentsMark(2)}` });
      expect(responder.said()).toEqual([copy.attachmentsNotImported(2)]);
    });

    it('records nothing for files alone, and tells the agent', async () => {
      await translator.handle(message({ text: '', files: 1 }));

      expect(useCases.addNote.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.attachmentsNotImported(1)]);
    });

    it('answers the use case\'s refusal by its code (a specialist who reads the ticket only)', async () => {
      useCases.addNote.refuse('NOTE_NOT_ALLOWED');
      await translator.handle(message({ userId: 'U0GRACE' }));

      expect(responder.said()).toEqual([copy.errors['NOTE_NOT_ALLOWED']]);
      expect(await echoes.cameFrom(NOTE, 'C0SUPPORT')).toBe(false);
      expect(logger.warnings).toEqual([{ event: 'slack_action_refused', fields: { code: 'NOTE_NOT_ALLOWED' } }]);
    });
  });

  // ADR-0056 §3: the ticket's thread in a team's channel is the escalation's: what is written there is a note of the escalation.
  describe('a message in a team\'s escalation thread', () => {
    const inTeam = { userId: 'U0GRACE', channelId: 'G0SPECIALISTS', threadTs: TEAM_TS };

    beforeEach(async () => {
      await threads.claim(TICKET, 'G0SPECIALISTS', 'task', NOW);
      await threads.complete(TICKET, 'G0SPECIALISTS', 'task', TEAM_TS, NOW);
      useCases.listEscalations.next = Ok([
        { id: '00000000-0000-7000-8000-0000000000e0', productId: PRODUCT, teamId: SPECIALISTS, state: 'RESOLVED' },
        { id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'IN_PROGRESS' },
      ]);
    });

    it('becomes a note of the open escalation of the ticket at the team of the channel, and is not mirrored back into it', async () => {
      await translator.handle(message(inTeam));

      expect(useCases.listEscalations.calls).toEqual([{ actor: GRACE, ticketId: TICKET }]);
      expect(useCases.addEscalationNote.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION, body: 'Revisé el cobro: factura (https://billing.example/1) & listo' }]);
      expect(useCases.addNote.calls).toEqual([]);
      expect(await echoes.cameFrom(ESCALATION_NOTE, 'G0SPECIALISTS')).toBe(true);
      expect(responder.ephemerals).toEqual([]);
    });

    it('takes the note of a member of the help desk too: the use case decides who may (ADR-0056 §1)', async () => {
      await translator.handle(message({ ...inTeam, userId: 'U0ADA' }));

      expect(useCases.addEscalationNote.calls).toEqual([expect.objectContaining({ actor: ADA, escalationId: ESCALATION })]);
    });

    it('tells the agent when the ticket has no open escalation at that team, and records nothing', async () => {
      useCases.listEscalations.next = Ok([{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'RETURNED' }]);
      await translator.handle(message(inTeam));

      expect(useCases.addEscalationNote.calls).toEqual([]);
      expect(useCases.addNote.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.noEscalationForNote]);
    });

    it.each([
      ['the escalations of the ticket cannot be read', 'listEscalations', 'TICKET_NOT_FOUND'],
      ['the note is refused', 'addEscalationNote', 'ESCALATION_ACTION_NOT_ALLOWED'],
    ] as const)('answers by its code when %s', async (_, useCase, code) => {
      useCases[useCase].refuse(code);
      await translator.handle(message(inTeam));

      expect(responder.said()).toEqual([copy.errors[code]]);
      expect(await echoes.cameFrom(ESCALATION_NOTE, 'G0SPECIALISTS')).toBe(false);
    });

    it('keeps the text of a message with files, marks that they were not imported, and tells the agent', async () => {
      await translator.handle(message({ ...inTeam, text: 'Adjunto el log', files: 1 }));

      expect(useCases.addEscalationNote.calls[0]).toMatchObject({ body: `Adjunto el log\n\n${copy.attachmentsMark(1)}` });
      expect(responder.said()).toEqual([copy.attachmentsNotImported(1)]);
    });

    it('stays a ticket note in the product channel', async () => {
      await translator.handle(message());

      expect(useCases.addNote.calls).toHaveLength(1);
      expect(useCases.addEscalationNote.calls).toEqual([]);
    });
  });

  describe('a channel shared with another organization (Slack Connect, golden rule 2)', () => {
    beforeEach(() => audiences.external.add('C0SUPPORT'));

    it.each([
      ['a message in a thread', message()],
      ['the reply button', press(SlackAction.REPLY)],
      ['the reply modal', submit(SlackView.REPLY_CONFIRM, {}, { replyText: 'Hola' })],
      ['the take button', press(SlackAction.TAKE_TICKET)],
    ])('never turns %s into anything: it explains why, ephemerally', async (_, inbound) => {
      await translator.handle(inbound);

      expect(responder.said()).toEqual([copy.external]);
      expect(Object.values(useCases).every((useCase) => useCase.calls.length === 0)).toBe(true);
      expect(responder.views).toEqual([]);
    });

    it('refuses as well when Slack cannot tell who reads the channel', async () => {
      audiences.external.clear();
      audiences.unknown = true;
      await translator.handle(message());

      expect(useCases.addNote.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.slackUnavailable]);
    });
  });

  describe('the ticket buttons', () => {
    it('takes the ticket for the agent who pressed "Tomar"', async () => {
      await translator.handle(press(SlackAction.TAKE_TICKET));

      expect(useCases.assign.calls).toEqual([{ actor: ADA, ticketId: TICKET, assigneeId: ADA.agentId }]);
      expect(responder.said()).toEqual([copy.took]);
    });

    it('opens the escalation modal with the specialist teams of the product, then escalates what it was given', async () => {
      await translator.handle(press(SlackAction.ESCALATE));

      expect(useCases.listTeams.calls).toEqual([{ actor: ADA, productId: PRODUCT, limit: 100 }]);
      const view = viewOf(responder);
      expect(responder.views[0]?.triggerId).toBe('trigger-1');
      expect(view.callback_id).toBe(SlackView.ESCALATE);
      expect(optionsOf(view, 'team')).toEqual([
        [SPECIALISTS, 'Facturación'],
        [OTHER_SPECIALISTS, 'Tecnología'],
      ]);
      expect(JSON.parse(view.private_metadata)).toEqual({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: PARENT_TS });

      await translator.handle(submit(SlackView.ESCALATE, { team: SPECIALISTS, reason: 'Cobro duplicado', summary: 'Dos cargos el lunes' }));
      expect(useCases.escalate.calls).toEqual([{ actor: ADA, ticketId: TICKET, teamId: SPECIALISTS, reason: 'Cobro duplicado', summary: 'Dos cargos el lunes' }]);
      expect(responder.said()).toEqual([copy.escalated]);
    });

    it('tells the agent when the product has no specialist team', async () => {
      useCases.listTeams.next = Ok({ items: [{ id: HELP_DESK, name: 'Mesa de ayuda', level: 1 }], nextCursor: null });
      await translator.handle(press(SlackAction.ESCALATE));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.noTeams]);
    });

    it('offers only the statuses the ticket\'s workflow version reaches from where it is (no archived one), then moves it', async () => {
      await translator.handle(press(SlackAction.CHANGE_STATUS));

      expect(useCases.workflowVersion.calls).toEqual([{ actor: ADA, productId: PRODUCT, number: '3' }]);
      const view = viewOf(responder);
      expect(view.callback_id).toBe(SlackView.CHANGE_STATUS);
      expect(optionsOf(view, 'status')).toEqual([
        [STATUS_WAITING, 'Esperando al cliente'],
        [STATUS_SOLVED, 'Resuelto'],
      ]);

      await translator.handle(submit(SlackView.CHANGE_STATUS, { status: STATUS_WAITING }));
      expect(useCases.transition.calls).toEqual([{ actor: ADA, ticketId: TICKET, toStatusId: STATUS_WAITING }]);
      expect(responder.said()).toEqual([copy.statusChanged]);
    });

    it('tells the agent when the ticket reaches no status from where it is, and opens nothing', async () => {
      useCases.workflowVersion.next = Ok({ transitions: [] });
      await translator.handle(press(SlackAction.CHANGE_STATUS));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.noTransitions]);
    });

    it.each([
      ['the ticket', 'getTicket', 'TICKET_NOT_FOUND'],
      ['the workflow version', 'workflowVersion', 'WORKFLOW_VERSION_NOT_FOUND'],
      ['the status catalog', 'statusCatalog', 'PRODUCT_NOT_FOUND'],
    ] as const)('answers a refusal to read %s while preparing the status modal by its code, and opens nothing', async (_, useCase, code) => {
      useCases[useCase].refuse(code);
      await translator.handle(press(SlackAction.CHANGE_STATUS));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.errors[code] ?? copy.failed]);
    });

    it.each([
      ['"Derivar"', SlackAction.ESCALATE],
      ['"Responder al cliente"', SlackAction.REPLY],
      ['"Cambiar estado"', SlackAction.CHANGE_STATUS],
    ])('tells the agent the ticket is not found when it reads it through a view that is not an agent\'s, after %s', async (_, action) => {
      useCases.getTicket.next = Ok({ viewer: 'CONTACT', id: TICKET });
      await translator.handle(press(action));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.errors['TICKET_NOT_FOUND']]);
    });

    // ADR-0121 §7: a viewer («Lector») reads the ticket and works nothing of it; the use case's view says so, and its refusals read the same fixed text.
    it.each([
      ['"Derivar"', SlackAction.ESCALATE],
      ['"Responder al cliente"', SlackAction.REPLY],
      ['"Cambiar estado"', SlackAction.CHANGE_STATUS],
    ])('tells a viewer its access is read-only after %s, and opens nothing', async (_, action) => {
      useCases.getTicket.next = Ok(agentView({ productAccess: true, readOnlyAccess: true }));
      await translator.handle(press(action));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.readOnly]);
      expect(copy.readOnly).not.toMatch(/equipo|nota/u);
    });

    // ADR-0191 §5: the privacy officer reads it whole in the panel, and no modal of Slack shows it to them either.
    it.each([
      ['"Derivar"', SlackAction.ESCALATE],
      ['"Responder al cliente"', SlackAction.REPLY],
      ['"Cambiar estado"', SlackAction.CHANGE_STATUS],
    ])('tells that a ticket whose data are frozen takes no change after %s, and opens nothing', async (_, action) => {
      useCases.getTicket.next = Ok(agentView({ frozenAt: FROZEN_AT }));
      await translator.handle(press(action));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.errors['TICKET_NOT_MODIFIABLE']]);
      expect(copy.errors['TICKET_NOT_MODIFIABLE']).toMatch(/datos del cliente congelados/u);
    });

    it('tells a viewer who presses "Tomar" its access is read-only, as the use case refused it, never that the ticket is of another team', async () => {
      useCases.assign.refuse('ASSIGNMENT_NOT_ALLOWED');
      await translator.handle(press(SlackAction.TAKE_TICKET));

      expect(useCases.assign.calls).toHaveLength(1);
      expect(responder.said()).toEqual([copy.errors['ASSIGNMENT_NOT_ALLOWED']]);
      expect(copy.errors['ASSIGNMENT_NOT_ALLOWED']).toMatch(/solo lectura/u);
      expect(copy.errors['ASSIGNMENT_NOT_ALLOWED']).not.toMatch(/equipo/u);
    });

    it('answers a refused status change by its code (golden rule 6)', async () => {
      useCases.transition.refuse('TRANSITION_VALIDATION_FAILED');
      await translator.handle(submit(SlackView.CHANGE_STATUS, { status: STATUS_SOLVED }));

      expect(responder.said()).toEqual([copy.errors['TRANSITION_VALIDATION_FAILED']]);
    });

    // ADR-0110 §3: Slack cannot show the confirmation, so it never sends one; the refusal points to the panel.
    it('answers a status change refused for open dependencies with a text that points to the panel, never confirming it', async () => {
      useCases.transition.refuse('TICKET_HAS_OPEN_DEPENDENCIES');
      await translator.handle(submit(SlackView.CHANGE_STATUS, { status: STATUS_SOLVED }));

      expect(responder.said()).toEqual([copy.errors['TICKET_HAS_OPEN_DEPENDENCIES']]);
      expect(copy.errors['TICKET_HAS_OPEN_DEPENDENCIES']).toMatch(/panel/i);
      expect(useCases.transition.calls).toEqual([{ actor: expect.anything(), ticketId: TICKET, toStatusId: STATUS_SOLVED }]);
    });

    it('answers a code without its own text with the generic one, never with the error\'s message', async () => {
      useCases.assign.refuse('SOMETHING_NEW');
      await translator.handle(press(SlackAction.TAKE_TICKET));

      expect(responder.said()).toEqual([copy.failed]);
    });
  });

  describe('replying to the customer (golden rules 1 and 4, ADR-0008)', () => {
    it('opens the reply modal for a member of the help desk, with the statuses it may move to', async () => {
      await translator.handle(press(SlackAction.REPLY));

      const view = viewOf(responder);
      expect(view.callback_id).toBe(SlackView.REPLY_COMPOSE);
      expect(optionsOf(view, 'status')).toHaveLength(2);
      expect(JSON.parse(view.private_metadata)).toEqual({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: PARENT_TS, contactName: 'Jane Customer' });
    });

    // ADR-0080 §9: no quick reply picker in Slack in this delivery, a link to the ticket in the panel instead.
    it('links the reply modal to the ticket in the panel, to use quick replies there', async () => {
      const linked = new SlackInboundTranslator({ useCases, actors, audiences, threads, bindings, echoes, responder, copy, clock: new FakeClock(NOW), logger, home: { handle: () => Promise.resolve() }, panelUrl: 'https://panel.example.test' });
      await linked.handle(press(SlackAction.REPLY));

      expect(JSON.stringify(viewOf(responder).blocks)).toContain(JSON.stringify(copy.modal.quickRepliesInPanel(`https://panel.example.test/inbox/${TICKET}`)).slice(1, -1));
    });

    it('tells a specialist to leave a note for the help desk instead (docs/06), and opens nothing', async () => {
      useCases.getTicket.next = Ok(agentView({ escalationAccess: true }));
      await translator.handle(press(SlackAction.REPLY, { userId: 'U0GRACE' }));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.specialistReply]);
    });

    it('shows the exact text as a preview before anything is sent, and asks for a text when there is none', () => {
      const compose = submit(SlackView.REPLY_COMPOSE, { reply_text: '  Hola Jane, ya está resuelto.  ', status: STATUS_WAITING }, { contactName: 'Jane Customer' }, { status: 'Esperando al cliente' });

      const ack = translator.immediate(compose) as { response_action: string; view: { callback_id: string; private_metadata: string; blocks: unknown[] } };
      expect(ack.response_action).toBe('update');
      expect(ack.view.callback_id).toBe(SlackView.REPLY_CONFIRM);
      expect(JSON.parse(ack.view.private_metadata)).toEqual({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: PARENT_TS, contactName: 'Jane Customer', replyText: 'Hola Jane, ya está resuelto.', statusId: STATUS_WAITING });
      expect(JSON.stringify(ack.view.blocks)).toContain('Hola Jane, ya está resuelto.');
      expect(JSON.stringify(ack.view.blocks)).toContain('Esperando al cliente');
      expect(translator.immediate(submit(SlackView.REPLY_COMPOSE, { reply_text: '   ' }))).toEqual({ response_action: 'errors', errors: { reply_text: copy.modal.replyRequired } });
      expect(translator.immediate(press(SlackAction.REPLY))).toBeUndefined();
    });

    it('asks for a shorter text when the reply would not fit in what Slack carries back to the confirmation', () => {
      // A control character is escaped as six characters in the JSON of the metadata.
      const ack = translator.immediate(submit(SlackView.REPLY_COMPOSE, { reply_text: `a${'\u0001'.repeat(600)}` }));

      expect(ack).toEqual({ response_action: 'errors', errors: { reply_text: copy.modal.replyTooLong } });
    });

    it('sends the confirmed reply through ReplyToCustomer, moves the status, and offers "Deshacer" and "Enviar ahora" for that reply', async () => {
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { contactName: 'Jane Customer', replyText: 'Hola Jane, ya está resuelto.', statusId: STATUS_WAITING }));

      expect(useCases.reply.calls).toEqual([{ actor: ADA, ticketId: TICKET, body: 'Hola Jane, ya está resuelto.', bodyFormat: 'MARKDOWN' }]);
      expect(useCases.transition.calls).toEqual([{ actor: ADA, ticketId: TICKET, toStatusId: STATUS_WAITING }]);
      const [said] = responder.ephemerals;
      expect(said?.text).toBe(copy.replyScheduled(10, 'Jane Customer'));
      expect(said?.to).toEqual({ channelId: 'C0SUPPORT', userId: 'U0ADA', threadTs: PARENT_TS });
      const buttons = (said?.blocks?.[1] as { elements: Array<{ action_id: string; value: string }> }).elements;
      expect(buttons.map((button) => [button.action_id, JSON.parse(button.value) as unknown])).toEqual([
        [SlackAction.UNDO_REPLY, { ticketId: TICKET, messageId: REPLY }],
        [SlackAction.SEND_REPLY_NOW, { ticketId: TICKET, messageId: REPLY }],
      ]);
    });

    // Decision D2 (2026-11-01): a reply written in Slack leaves with HTML and the whole signature, and its text reads literally: Slack's formatting is not interpreted.
    it.each([
      ['marks of markdown', '*negrita* _cursiva_ `código` ~tachado~ [enlace](https://x.example) ![foto](attachment:1)'],
      ['marks at the start of a line', '# título\n- uno\n1. dos\n> cita\n---'],
      ['paragraphs', 'uno\n\ndos\n\n\ntres'],
      ['Slack\'s own syntax', '<https://x.example|enlace> <@U0ADA> &amp; :smile:'],
      ['html', '<b>hola</b> <script>alert(1)</script>'],
      ['a final exclamation mark', '¡Listo!'],
      ['indentation and control characters', 'uno\u0001 dos\u000b\ttres'],
    ])('sends %s as escaped markdown, a body of the subset that reads as what was typed', async (_, typed) => {
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { replyText: typed }));

      const [call] = useCases.reply.calls as Array<{ body: string; bodyFormat: string }>;
      expect(call?.bodyFormat).toBe('MARKDOWN');
      expect(call?.body).toBe(escapeMarkdownText(typed));
      expect(checkMarkdownBody(call?.body ?? '', []).isOk()).toBe(true);
      expect(plainTextOf(call?.body ?? '', 'MARKDOWN').replace(/\n{2,}/g, '\n\n')).toBe(typed.replace(/\n{2,}/g, '\n\n'));
    });

    // What `escapeMarkdownText` does with spaces at a line's edges today: the words read literally, indentation as non-breaking spaces, and spaces at a line's end go.
    it.each([
      ['text starting with spaces', '   empieza con espacios', '\u00a0\u00a0\u00a0empieza con espacios'],
      ['an indented line after a newline', 'uno\n    dos', 'uno\n\u00a0\u00a0\u00a0\u00a0dos'],
      ['a line of only spaces', 'uno\n   \ndos', 'uno\n\ndos'],
      ['trailing spaces', 'uno   \ndos   ', 'uno\ndos'],
    ])('accepts %s, and its words read back as typed', async (_, typed, read) => {
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { replyText: typed }));

      const [call] = useCases.reply.calls as Array<{ body: string; bodyFormat: string }>;
      expect(checkMarkdownBody(call?.body ?? '', []).isOk()).toBe(true);
      expect(plainTextOf(call?.body ?? '', 'MARKDOWN')).toBe(read);
    });

    it('fits the longest reply Slack takes within the limit of a markdown body, whatever the escape adds', () => {
      expect(escapeMarkdownText('*'.repeat(REPLY_MAX)).length).toBeLessThanOrEqual(MAX_MARKDOWN_BODY);
    });

    it('moves no status when the reply is refused, and says why', async () => {
      useCases.reply.refuse('REPLY_NOT_ALLOWED');
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { replyText: 'Hola', statusId: STATUS_WAITING }));

      expect(useCases.transition.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.errors['REPLY_NOT_ALLOWED']]);
    });

    it('keeps the reply scheduled when only the status change is refused, and says so', async () => {
      useCases.transition.refuse('TRANSITION_NOT_ALLOWED');
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { replyText: 'Hola', statusId: STATUS_WAITING }));

      expect(responder.said()).toEqual([copy.replyScheduled(10, undefined), `${copy.replyStatusFailed} ${copy.errors['TRANSITION_NOT_ALLOWED'] ?? ''}`]);
    });

    it('keeps the reply scheduled when the status it asked for would resolve a ticket with open dependencies, and points to the panel (ADR-0110 §3)', async () => {
      useCases.transition.refuse('TICKET_HAS_OPEN_DEPENDENCIES');
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { replyText: 'Hola', statusId: STATUS_WAITING }));

      expect(responder.said()).toEqual([copy.replyScheduled(10, undefined), `${copy.replyStatusFailed} ${copy.errors['TICKET_HAS_OPEN_DEPENDENCIES'] ?? ''}`]);
      expect(useCases.transition.calls).toEqual([{ actor: expect.anything(), ticketId: TICKET, toStatusId: STATUS_WAITING }]);
    });

    it('undoes the reply for its author and opens the modal again with the text', async () => {
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(useCases.cancelReply.calls).toEqual([{ actor: ADA, ticketId: TICKET, messageId: REPLY }]);
      expect(responder.said()).toEqual([copy.replyUndone]);
      const view = viewOf(responder);
      expect(view.callback_id).toBe(SlackView.REPLY_COMPOSE);
      expect(JSON.stringify(view.blocks)).toContain('Hola Jane, ya está resuelto.');
    });

    it('opens the modal of an undone reply with the text as it was typed, not its escaped markdown', async () => {
      useCases.cancelReply.next = Ok({ messageId: REPLY, body: escapeMarkdownText('Hola *Jane*, 1. listo!'), bodyFormat: 'MARKDOWN' as const, attachments: [] });
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      const blocks = JSON.stringify(viewOf(responder).blocks);
      expect(blocks).toContain('Hola *Jane*, 1. listo!');
      expect(blocks).not.toContain('\\\\');
    });

    it('opens the modal of a reply stored as plain text with its text as it is', async () => {
      useCases.cancelReply.next = Ok({ messageId: REPLY, body: 'Hola *Jane*', bodyFormat: 'PLAIN' as const, attachments: [] });
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(JSON.stringify(viewOf(responder).blocks)).toContain('Hola *Jane*');
    });

    // Slack's trigger id expires about 3 seconds after the click: the modal opens before anything else is said, reading the ticket once.
    it('opens the modal of an undone reply before telling anything, reading the ticket once', async () => {
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(responder.order).toEqual(['view', 'ephemeral']);
      expect(useCases.getTicket.calls).toHaveLength(1);
    });

    it('hands the text of an undone reply back in an ephemeral message when its modal cannot open: it is never lost', async () => {
      responder.viewsFail = true;
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(responder.said()).toEqual([copy.replyUndoneText('Hola Jane, ya está resuelto.')]);
    });

    it('hands the text back as well when the ticket cannot be read after the undo', async () => {
      useCases.getTicket.refuse('TICKET_NOT_FOUND');
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(responder.said()).toEqual([copy.errors['TICKET_NOT_FOUND'], copy.replyUndoneText('Hola Jane, ya está resuelto.')]);
    });

    it('says the reply is being sent, without "Deshacer" nor "Enviar ahora", when the product has no undo window', async () => {
      useCases.reply.next = Ok({ messageId: REPLY, sendAt: NOW });
      await translator.handle(submit(SlackView.REPLY_CONFIRM, {}, { replyText: 'Hola' }));

      expect(responder.ephemerals).toEqual([{ to: { channelId: 'C0SUPPORT', userId: 'U0ADA', threadTs: PARENT_TS }, text: copy.replySent }]);
    });

    it('sends the reply now for its author', async () => {
      await translator.handle(press(SlackAction.SEND_REPLY_NOW, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(useCases.sendReplyNow.calls).toEqual([{ actor: ADA, ticketId: TICKET, messageId: REPLY }]);
      expect(responder.said()).toEqual([copy.replySentNow]);
    });

    it('says the undo came too late when the reply already left', async () => {
      useCases.cancelReply.refuse('REPLY_DELIVERY_STATE_CONFLICT');
      await translator.handle(press(SlackAction.UNDO_REPLY, { value: { ticketId: TICKET, messageId: REPLY } }));

      expect(responder.said()).toEqual([copy.errors['REPLY_DELIVERY_STATE_CONFLICT']]);
      expect(responder.views).toEqual([]);
    });
  });

  describe('the escalation buttons in a team\'s thread (ADR-0055 §7)', () => {
    const inTeam = { userId: 'U0GRACE', channelId: 'G0SPECIALISTS', value: { ticketId: TICKET, teamId: SPECIALISTS } };

    it('takes the open escalation of the ticket for the team of the channel', async () => {
      await translator.handle(press(SlackAction.TAKE_ESCALATION, inTeam));

      expect(useCases.listEscalations.calls).toEqual([{ actor: GRACE, ticketId: TICKET }]);
      expect(useCases.takeEscalation.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION }]);
      expect(responder.said()).toEqual([copy.escalationTaken]);
    });

    it('tells the specialist when the ticket has no open escalation for that team', async () => {
      useCases.listEscalations.next = Ok([{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'RETURNED' }]);
      await translator.handle(press(SlackAction.TAKE_ESCALATION, inTeam));

      expect(useCases.takeEscalation.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.noEscalation]);
    });

    it('asks the help desk a question through its modal', async () => {
      useCases.listEscalations.next = Ok([{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'IN_PROGRESS' }]);
      await translator.handle(press(SlackAction.REQUEST_INFORMATION, inTeam));
      const view = viewOf(responder);
      expect(view.callback_id).toBe(SlackView.REQUEST_INFORMATION);
      const context = JSON.parse(view.private_metadata) as Record<string, unknown>;
      expect(context).toEqual({ ticketId: TICKET, channelId: 'G0SPECIALISTS', threadTs: PARENT_TS, escalationId: ESCALATION });

      await translator.handle({ ...submit(SlackView.REQUEST_INFORMATION, { question: '¿Qué tarjeta usó?' }, context), userId: 'U0GRACE' });
      expect(useCases.requestInformation.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION, question: '¿Qué tarjeta usó?' }]);
      expect(responder.said()).toEqual([copy.informationRequested]);
    });

    // The question would be refused on submission and lost: the modal only opens on an escalation the team works (IN_PROGRESS).
    it('does not open the question modal on an escalation nobody took yet, and says to take it first', async () => {
      await translator.handle(press(SlackAction.REQUEST_INFORMATION, inTeam));

      expect(responder.views).toEqual([]);
      expect(useCases.requestInformation.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.escalationNotTaken]);
    });

    it('does not open the question modal while the escalation already waits for an answer', async () => {
      useCases.listEscalations.next = Ok([{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'AWAITING_INFORMATION' }]);
      await translator.handle(press(SlackAction.REQUEST_INFORMATION, inTeam));

      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy.errors['INVALID_ESCALATION_TRANSITION']]);
    });

    it('gives the typed question back, quoted and escaped, when asking is refused after the modal opened', async () => {
      useCases.requestInformation.next = Err(new EscalationTransitionNotAllowedError('PENDING'));
      await translator.handle({ ...submit(SlackView.REQUEST_INFORMATION, { question: '¿Usó la tarjeta <Visa> & otra?\nGracias' }, { channelId: 'G0SPECIALISTS', escalationId: ESCALATION }), userId: 'U0GRACE' });

      expect(responder.said()).toEqual([`${copy.escalationNotTaken}\n${copy.questionNotSent('> ¿Usó la tarjeta &lt;Visa&gt; &amp; otra?\n> Gracias')}`]);
    });

    it('gives the question back after any other refusal too, keeping its text', async () => {
      useCases.requestInformation.refuse('ESCALATION_LIMIT_REACHED');
      await translator.handle({ ...submit(SlackView.REQUEST_INFORMATION, { question: '¿Qué tarjeta usó?' }, { channelId: 'G0SPECIALISTS', escalationId: ESCALATION }), userId: 'U0GRACE' });

      expect(responder.said()).toEqual([`${copy.errors['ESCALATION_LIMIT_REACHED']}\n${copy.questionNotSent('> ¿Qué tarjeta usó?')}`]);
    });

    it('returns the escalation with its reason through its modal', async () => {
      await translator.handle(press(SlackAction.RETURN_ESCALATION, inTeam));
      const context = JSON.parse(viewOf(responder).private_metadata) as Record<string, unknown>;

      await translator.handle({ ...submit(SlackView.RETURN_ESCALATION, { reason: 'No es de facturación' }, context), userId: 'U0GRACE' });
      expect(useCases.returnEscalation.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION, reason: 'No es de facturación' }]);
      expect(responder.said()).toEqual([copy.escalationReturned]);
    });

    it('redirects to another specialist team of the product, never offering the current one', async () => {
      await translator.handle(press(SlackAction.REDIRECT_ESCALATION, inTeam));
      const view = viewOf(responder);
      expect(optionsOf(view, 'team')).toEqual([[OTHER_SPECIALISTS, 'Tecnología']]);

      const context = JSON.parse(view.private_metadata) as Record<string, unknown>;
      await translator.handle({ ...submit(SlackView.REDIRECT_ESCALATION, { team: OTHER_SPECIALISTS, reason: 'Es un error del sistema' }, context), userId: 'U0GRACE' });
      expect(useCases.redirectEscalation.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION, teamId: OTHER_SPECIALISTS, reason: 'Es un error del sistema' }]);
      expect(responder.said()).toEqual([copy.escalationRedirected]);
    });

    it('answers the redirect limit by its code', async () => {
      useCases.redirectEscalation.refuse('REDIRECT_LIMIT_REACHED');
      await translator.handle({ ...submit(SlackView.REDIRECT_ESCALATION, { team: OTHER_SPECIALISTS, reason: 'x' }, { channelId: 'G0SPECIALISTS', escalationId: ESCALATION }), userId: 'U0GRACE' });

      expect(responder.said()).toEqual([copy.errors['REDIRECT_LIMIT_REACHED']]);
    });

    // Why the escalation refused, never the generic "No puedes hacer eso": the four buttons are the same for everyone in the channel.
    describe('saying why an escalation refused', () => {
      const atTeam = { channelId: 'G0SPECIALISTS', escalationId: ESCALATION };
      const targetTeamCommands = [
        ['taking it', 'takeEscalation', press(SlackAction.TAKE_ESCALATION, { ...inTeam, userId: 'U0ADA' })],
        ['asking for information', 'requestInformation', { ...submit(SlackView.REQUEST_INFORMATION, { question: 'x' }, atTeam), userId: 'U0ADA' }],
        ['returning it', 'returnEscalation', { ...submit(SlackView.RETURN_ESCALATION, { reason: 'x' }, atTeam), userId: 'U0ADA' }],
        ['redirecting it', 'redirectEscalation', { ...submit(SlackView.REDIRECT_ESCALATION, { team: OTHER_SPECIALISTS, reason: 'x' }, atTeam), userId: 'U0ADA' }],
      ] as const;
      /** What a refusal of a target-team command says: asking for information also gives its question ('x') back. */
      const refusalOf = (useCase: string, said: string): string => (useCase === 'requestInformation' ? `${said}\n${copy.questionNotSent('> x')}` : said);

      it.each(targetTeamCommands)('tells an agent who is not a member of the team the escalation is at so, when %s', async (_, useCase, inbound) => {
        useCases[useCase].refuse('ESCALATION_ACTION_NOT_ALLOWED');
        await translator.handle(inbound);

        expect(responder.said()).toEqual([refusalOf(useCase, copy.escalationNotTargetMember)]);
        expect(logger.warnings).toEqual([{ event: 'slack_action_refused', fields: { code: 'ESCALATION_ACTION_NOT_ALLOWED' } }]);
      });

      it('tells the specialist that asks on an escalation nobody took yet to take it first', async () => {
        useCases.requestInformation.next = Err(new EscalationTransitionNotAllowedError('PENDING'));
        await translator.handle({ ...submit(SlackView.REQUEST_INFORMATION, { question: 'x' }, atTeam), userId: 'U0GRACE' });

        expect(responder.said()).toEqual([refusalOf('requestInformation', copy.escalationNotTaken)]);
      });

      it.each([
        ...targetTeamCommands,
        ['adding a note', 'addEscalationNote', submit(SlackView.ADD_ESCALATION_NOTE, { escalation: ESCALATION, note: 'x' })],
        ['answering it', 'provideInformation', submit(SlackView.PROVIDE_ESCALATION_INFORMATION, { escalation: ESCALATION, answer: 'x' })],
      ] as const)('tells the agent the escalation is already closed, when %s', async (_, useCase, inbound) => {
        for (const state of ['RESOLVED', 'RETURNED']) {
          useCases[useCase].next = Err(new EscalationTransitionNotAllowedError(state));
          await translator.handle(inbound);
        }

        expect(responder.said()).toEqual([refusalOf(useCase, copy.escalationClosed), refusalOf(useCase, copy.escalationClosed)]);
      });

      it('keeps the text of the code for any other state, and the generic one for a refusal of the help desk side', async () => {
        useCases.takeEscalation.next = Err(new EscalationTransitionNotAllowedError('IN_PROGRESS'));
        await translator.handle(press(SlackAction.TAKE_ESCALATION, inTeam));
        useCases.addEscalationNote.refuse('ESCALATION_ACTION_NOT_ALLOWED');
        await translator.handle({ ...submit(SlackView.ADD_ESCALATION_NOTE, { escalation: ESCALATION, note: 'x' }), userId: 'U0GRACE' });

        expect(responder.said()).toEqual([copy.errors['INVALID_ESCALATION_TRANSITION'], copy.errors['ESCALATION_ACTION_NOT_ALLOWED']]);
      });
    });
  });

  // ADR-0056 §4: the help desk works its escalations from the ticket's thread, never needing the team channels.
  describe('the help desk buttons of an escalation step in the ticket\'s thread', () => {
    const OTHER_ESCALATION = '00000000-0000-7000-8000-0000000000e2';
    const step = { value: { ticketId: TICKET, escalationId: OTHER_ESCALATION } };
    beforeEach(() => {
      useCases.listEscalations.next = Ok([
        { id: '00000000-0000-7000-8000-0000000000e0', productId: PRODUCT, teamId: SPECIALISTS, state: 'RESOLVED' },
        { id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'AWAITING_INFORMATION' },
        { id: OTHER_ESCALATION, productId: PRODUCT, teamId: OTHER_SPECIALISTS, state: 'IN_PROGRESS' },
      ]);
    });
    const initialOf = (view: ReturnType<typeof viewOf>) => (view.blocks.find((block) => block['block_id'] === 'escalation')?.['element'] as { initial_option?: { value: string } }).initial_option?.value;

    it('opens the note modal with the open escalations of the ticket, the one of the step chosen, then adds the note', async () => {
      await translator.handle(press(SlackAction.ADD_ESCALATION_NOTE, step));
      const view = viewOf(responder);
      expect(view.callback_id).toBe(SlackView.ADD_ESCALATION_NOTE);
      expect(optionsOf(view, 'escalation')).toEqual([[ESCALATION, 'Facturación · espera información'], [OTHER_ESCALATION, 'Tecnología · en curso']]);
      expect(initialOf(view)).toBe(OTHER_ESCALATION);
      expect(JSON.parse(view.private_metadata)).toEqual({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: PARENT_TS });

      await translator.handle(submit(SlackView.ADD_ESCALATION_NOTE, { escalation: OTHER_ESCALATION, note: 'La tarjeta es Visa' }));
      expect(useCases.addEscalationNote.calls).toEqual([{ actor: ADA, escalationId: OTHER_ESCALATION, body: 'La tarjeta es Visa' }]);
      expect(responder.said()).toEqual([copy.escalationNoteAdded]);
    });

    it('opens the answer modal with the escalations waiting for the help desk only, then answers', async () => {
      await translator.handle(press(SlackAction.PROVIDE_ESCALATION_INFORMATION, { value: { ticketId: TICKET, escalationId: ESCALATION } }));
      const view = viewOf(responder);
      expect(view.callback_id).toBe(SlackView.PROVIDE_ESCALATION_INFORMATION);
      expect(optionsOf(view, 'escalation')).toEqual([[ESCALATION, 'Facturación · espera información']]);
      expect(initialOf(view)).toBe(ESCALATION);

      await translator.handle(submit(SlackView.PROVIDE_ESCALATION_INFORMATION, { escalation: ESCALATION, answer: 'Es la Visa terminada en 42' }));
      expect(useCases.provideInformation.calls).toEqual([{ actor: ADA, escalationId: ESCALATION, answer: 'Es la Visa terminada en 42' }]);
      expect(responder.said()).toEqual([copy.informationProvided]);
    });

    it('chooses the first one when the escalation of the step is no longer open', async () => {
      await translator.handle(press(SlackAction.ADD_ESCALATION_NOTE, { value: { ticketId: TICKET, escalationId: '00000000-0000-7000-8000-0000000000e0' } }));
      expect(initialOf(viewOf(responder))).toBe(ESCALATION);
    });

    it.each([
      [SlackAction.ADD_ESCALATION_NOTE, [{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'RETURNED' }], 'noOpenEscalation'],
      [SlackAction.PROVIDE_ESCALATION_INFORMATION, [{ id: ESCALATION, productId: PRODUCT, teamId: SPECIALISTS, state: 'IN_PROGRESS' }], 'noPendingQuestion'],
    ] as const)('says so and opens nothing for %s when nothing is left to act on', async (action, rows, said) => {
      useCases.listEscalations.next = Ok(rows);
      await translator.handle(press(action, step));
      expect(responder.views).toEqual([]);
      expect(responder.said()).toEqual([copy[said]]);
    });

    it('answers a refusal by its code (a specialist cannot answer for the help desk)', async () => {
      useCases.provideInformation.refuse('ESCALATION_ACTION_NOT_ALLOWED');
      await translator.handle({ ...submit(SlackView.PROVIDE_ESCALATION_INFORMATION, { escalation: ESCALATION, answer: 'x' }), userId: 'U0GRACE' });
      expect(responder.said()).toEqual([copy.errors['ESCALATION_ACTION_NOT_ALLOWED']]);
    });

    it('executes nothing in a channel shared with another organization (golden rule 2)', async () => {
      audiences.external.add('C0SUPPORT');
      await translator.handle(press(SlackAction.ADD_ESCALATION_NOTE, step));
      await translator.handle(submit(SlackView.ADD_ESCALATION_NOTE, { escalation: ESCALATION, note: 'x' }));
      expect(useCases.listEscalations.calls).toEqual([]);
      expect(useCases.addEscalationNote.calls).toEqual([]);
      expect(responder.said()).toEqual([copy.external, copy.external]);
    });
  });

  /** ADR-0074: what happens in the Home tab is the Home's to handle: the agent's own view, not a channel, so no audience is asked and nothing is said there. */
  it.each([
    ['opened', { kind: 'HOME_OPENED', userId: 'U0ADA', teamId: 'T0ACME', hash: 'h1' } as const],
    ['pressed', { kind: 'HOME_ACTION', userId: 'U0ADA', triggerId: 't', viewId: 'V1', hash: 'h1', action: SlackHomeAction.REFRESH, value: {} } as const],
    ['modal submitted', { kind: 'HOME_SUBMISSION', userId: 'U0ADA', view: SlackHomeModal.LINK_TICKET, context: { home: true, ticketId: TICKET }, values: { escalation: ESCALATION } } as const],
  ])('hands the Home tab %s to the Home, and nothing else', async (_, inbound) => {
    audiences.unknown = true;
    expect(translator.immediate(inbound)).toBeUndefined(); // a Home modal closes: its outcome is said in the Home

    await translator.handle(inbound);

    expect(homes).toEqual([inbound]);
    expect(responder.ephemerals).toEqual([]);
    expect(Object.values(useCases).every((useCase) => useCase.calls.length === 0)).toBe(true);
  });

  it('never logs what a person wrote', async () => {
    useCases.addNote.refuse('NOTE_NOT_ALLOWED');
    await translator.handle(message({ text: 'CANARY-SECRET' }));
    await translator.handle(message({ text: 'CANARY-SECRET', userId: 'U0NOBODY' }));

    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });

  it('uses the button value only to name ids: a forged value is parsed, not trusted (the use case decides)', async () => {
    const FORGED = '00000000-0000-7000-8000-0000000000ff';
    useCases.assign.refuse('TICKET_NOT_FOUND');
    expect(actionValueOf({ ticketId: TICKET })).toBe(`{"ticketId":"${TICKET}"}`);

    await translator.handle(press(SlackAction.TAKE_TICKET, { value: { ticketId: FORGED } }));

    expect(useCases.assign.calls).toEqual([{ actor: ADA, ticketId: FORGED, assigneeId: ADA.agentId }]);
    expect(responder.said()).toEqual([copy.errors['TICKET_NOT_FOUND']]);
  });

  it('tells the person when the work fails on a fault, and lets the fault through for the sink to log', async () => {
    useCases.addNote.execute = () => Promise.reject(new TypeError('mongo down'));

    await expect(translator.handle(message())).rejects.toThrow(TypeError);

    expect(responder.ephemerals).toEqual([{ to: { channelId: 'C0SUPPORT', userId: 'U0ADA', threadTs: PARENT_TS }, text: copy.failed }]);
  });
});
