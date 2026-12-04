import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemorySlackHomeViewers } from '../../../../../test/in-memory/in-memory-slack-home-viewers.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { EscalationTransitionNotAllowedError } from '../../../../escalations/domain/escalation.errors.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { PublishSlackHomeCommand } from '../../../application/publish-slack-home.js';
import type { SlackBlock, TicketDigest } from '../../../application/ports/slack-threads.js';
import { SlackHomeAction, SlackHomeModal } from '../slack-actions.js';
import { slackInboundCopyOf } from '../slack-inbound-copy.js';
import type { OpenedView, SlackActors, SlackResponder, ViewUpdate, ViewUpdateOutcome } from '../slack-inbound-ports.js';
import { SlackHomeInteractions } from '../slack-home-interactions.js';
import type { HomeInbound } from '../slack-home-interactions.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const OTHER_ESCALATION = '00000000-0000-7000-8000-0000000000e2';
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const SECOND = '00000000-0000-7000-8000-0000000000c2';
const THIRD = '00000000-0000-7000-8000-0000000000c3';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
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
  refuse(error: DomainError | string): void {
    this.next = Err(typeof error === 'string' ? new Refused(error) : error);
  }
  execute = (command: C): Promise<never> => {
    this.calls.push(command);
    return Promise.resolve(this.next as never);
  };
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

class FakeResponder implements Pick<SlackResponder, 'openView' | 'updateView'> {
  readonly views: Array<{ readonly triggerId: string; readonly view: SlackBlock }> = [];
  readonly updates: ViewUpdate[] = [];
  /** Slack does not open the modal (an expired trigger id). */
  fails = false;
  /** What Slack answers to a replacement: the person closed the modal (`not_found`, `hash_conflict`) or another failure; the real responder logs its code. */
  updateAnswer: ViewUpdateOutcome = 'UPDATED';
  openView(triggerId: string, view: SlackBlock): Promise<OpenedView> {
    if (this.fails) return Promise.resolve({ opened: false });
    this.views.push({ triggerId, view });
    return Promise.resolve({ opened: true, viewId: 'VMODAL1', hash: 'hash-1' });
  }
  updateView(update: ViewUpdate): Promise<ViewUpdateOutcome> {
    if (this.updateAnswer === 'UPDATED') this.updates.push(update);
    return Promise.resolve(this.updateAnswer);
  }
}

type ModalJson = { callback_id: string; private_metadata: string; title: { text: string }; submit?: unknown; blocks: Array<{ block_id?: string; text?: { text: string }; element?: { options?: Array<{ value: string; text: { text: string } }> } }> };
const asModal = (view: SlackBlock | undefined) => view as ModalJson;
/** The text of a modal that only says something: its one section. */
const saidIn = (view: SlackBlock | undefined) => asModal(view).blocks.map((block) => block.text?.text).join('\n');

/** A row of «Mis derivaciones», as ListMyHelpDeskEscalations reads it: with its texts nowhere, as a list never carries them. */
const summary = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  ticketIds: [THIRD],
  state: 'PENDING',
  teamId: SPECIALISTS,
  level: 2,
  takerId: null,
  tickets: [{ id: THIRD, number: 'IBU-1003', subject: 'Raw subject', excerpt: 'Raw excerpt', priority: 'NORMAL' }],
  sla: null,
  ...overrides,
});

const digest = (id: string, number: string): TicketDigest => ({
  id,
  excerptAsSubject: false,
  number,
  productId: PRODUCT,
  productName: 'iBuilder',
  subject: 'Working subject [correo del cliente]',
  contactName: 'Ana Pérez',
  companyName: 'Acme',
  assigneeName: 'Ada',
  statusCategory: 'OPEN',
});

const useCasesOf = () => ({
  takeEscalation: new Recorded({ escalationId: ESCALATION, state: 'IN_PROGRESS' }),
  getTicket: new Recorded<unknown, unknown>({ viewer: 'AGENT', id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK }),
  listTeams: new Recorded<unknown, unknown>({ items: [{ id: HELP_DESK, name: 'Mesa de ayuda', level: 1 }, { id: SPECIALISTS, name: 'Facturación', level: 2 }], nextCursor: null }),
  myEscalations: new Recorded<unknown, unknown>({ items: [summary(ESCALATION)], nextCursor: null }),
  getEscalation: new Recorded<unknown, unknown>({
    id: ESCALATION,
    productId: PRODUCT,
    originTicketId: TICKET,
    ticketIds: [TICKET, SECOND, THIRD],
    state: 'IN_PROGRESS',
    reason: 'Secret reason',
    summary: 'Secret summary',
    tickets: [
      { id: TICKET, number: 'IBU-1001', subject: 'Origin raw', excerpt: 'Origin excerpt', priority: 'NORMAL' },
      { id: SECOND, number: 'IBU-1002', subject: 'Raw subject', excerpt: 'Raw excerpt', priority: 'NORMAL' },
      { id: THIRD, number: 'IBU-1003', subject: null, excerpt: 'Hola, mi correo es secreto', priority: 'NORMAL' },
    ],
  }),
  linkTicket: new Recorded({ escalationId: ESCALATION, ticketId: TICKET, linked: true }),
  unlinkTicket: new Recorded({ escalationId: ESCALATION, ticketId: SECOND, unlinked: true }),
});

const opened = (userId: string, hash?: string): HomeInbound => ({ kind: 'HOME_OPENED', userId, teamId: 'T0ACME', hash });
const refresh = (userId: string, hash?: string): HomeInbound => ({ kind: 'HOME_ACTION', userId, triggerId: 't', viewId: 'V1', hash, action: SlackHomeAction.REFRESH, value: {} });
const take = (userId: string, escalationId = ESCALATION): HomeInbound => ({ kind: 'HOME_ACTION', userId, triggerId: 't', viewId: 'V1', hash: 'h1', action: SlackHomeAction.TAKE_ESCALATION, value: { escalationId } });

/** ADR-0074 §3-§5: what the agent does in their Home tab, the agent's own view and not a channel: no audience to check, only who the Slack user is. */
describe('SlackHomeInteractions', () => {
  let useCases: ReturnType<typeof useCasesOf>;
  let actors: FakeActors;
  let logger: FakeAppLogger;
  let homes: PublishSlackHomeCommand[];
  let interactions: SlackHomeInteractions;
  let responder: FakeResponder;
  let viewers: InMemorySlackHomeViewers;
  const clock = new FakeClock(new Date('2026-10-20T12:00:00.000Z'));

  beforeEach(() => {
    viewers = new InMemorySlackHomeViewers();
    homes = [];
    useCases = useCasesOf();
    actors = new FakeActors();
    logger = new FakeAppLogger();
    const publish = { execute: (command: PublishSlackHomeCommand) => (homes.push(command), Promise.resolve({ kind: 'PUBLISHED' as const })) };
    responder = new FakeResponder();
    const digests = { ticketOf: (id: string) => Promise.resolve(id === SECOND ? digest(SECOND, 'IBU-1002') : id === THIRD ? digest(THIRD, 'IBU-1003') : undefined) };
    interactions = new SlackHomeInteractions({ tenantId: TEST_TENANT_ID, actors, publish, useCases, responder, digests, copy, viewers, clock, logger });
  });

  const nothingExecuted = (): boolean => Object.values(useCases).every((useCase) => useCase.calls.length === 0);

  describe('opening and Refresh', () => {
    it.each([
      ['opened', opened('U0ADA', 'h1')],
      ['refreshed', refresh('U0ADA', 'h1')],
    ])('publishes the Home read as the mapped agent when it is %s, over the view Slack had', async (_, inbound) => {
      await interactions.handle(inbound);

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: 'h1' }]);
      expect(nothingExecuted()).toBe(true);
    });

    it('publishes the fixed view for a Slack user who maps to no agent, and nothing else', async () => {
      await interactions.handle(opened('U0NOBODY'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined }]);
      expect(logger.warnings.map((warning) => warning.event)).toEqual(['slack_actor_unmapped']);
    });

    // ADR-0074 §5: only who opened the Home lately gets a republication, so each opening is recorded (ids and the instant only).
    it('records that the mapped agent opened the Home, and not a press of Refresh', async () => {
      await interactions.handle(opened('U0ADA', 'h1'));
      clock.advance({ minutes: 1 });
      await interactions.handle(refresh('U0ADA', 'h2'));

      expect([...viewers.entries]).toEqual([['U0ADA', { agentId: ADA.agentId, lastOpenedAt: new Date('2026-10-20T12:00:00.000Z') }]]);
    });

    it('forgets a Slack user who opens the Home and maps to no agent now', async () => {
      await viewers.opened('U0NOBODY', ADA.agentId, clock.now());

      await interactions.handle(opened('U0NOBODY'));

      expect(viewers.entries.size).toBe(0);
    });

    // Review finding: the bookkeeping of who opened the Home is best-effort; a store that is down never leaves the Home unpublished.
    it.each([
      ['records the opening of a mapped agent', 'opened', 'U0ADA', ADA],
      ['forgets a Slack user who maps to no agent', 'forget', 'U0NOBODY', undefined],
    ] as const)('publishes the Home when it cannot record who opened it (%s), and logs the fault by its code only', async (_, operation, userId, actor) => {
      const fault = Object.assign(new Error('mongo down: U0ADA opened their Home'), { code: 'ECONNREFUSED' });
      viewers[operation] = () => Promise.reject(fault);

      await interactions.handle(opened(userId, 'h1'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: userId, actor, hash: 'h1' }]);
      expect(logger.warnings.filter((warning) => warning.event === 'slack_home_viewers_failed')).toEqual([
        { event: 'slack_home_viewers_failed', fields: { operation, error: 'Error', code: 'ECONNREFUSED' } },
      ]);
      expect(JSON.stringify(logger.warnings)).not.toContain('mongo down');
    });

    it('lets a fault through for the sink to log', async () => {
      actors.actorOf = () => Promise.reject(new TypeError('slack down'));

      await expect(interactions.handle(opened('U0ADA'))).rejects.toThrow(TypeError);
    });
  });

  // ADR-0074 §3, ADR-0055 §1: «Take escalation» goes to TakeEscalation with the mapped agent; its policy decides, and the Home is published again either way.
  describe('«Take escalation»', () => {
    it('takes the escalation as the mapped agent and publishes their Home again with the outcome at the top', async () => {
      await interactions.handle(take('U0GRACE'));

      expect(useCases.takeEscalation.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION }]);
      // Read again now: no hash, so the outcome is never lost to a publication made meanwhile.
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0GRACE', actor: GRACE, hash: undefined, notice: copy.escalationTaken }]);
    });

    it('executes nothing for a Slack user who maps to no agent, and publishes the fixed view', async () => {
      await interactions.handle(take('U0NOBODY'));

      expect(nothingExecuted()).toBe(true);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined }]);
      expect(logger.warnings.map((warning) => warning.event)).toEqual(['slack_actor_unmapped']);
    });

    it.each([
      ['a member of another team', 'ESCALATION_ACTION_NOT_ALLOWED', copy.escalationNotTargetMember],
      ['a closed escalation', new EscalationTransitionNotAllowedError('RESOLVED'), copy.escalationClosed],
      ['an escalation someone took first', new EscalationTransitionNotAllowedError('IN_PROGRESS'), copy.errors['INVALID_ESCALATION_TRANSITION']],
      ['an escalation that is not found', 'ESCALATION_NOT_FOUND', copy.errors['ESCALATION_NOT_FOUND']],
    ])('tells %s with today\'s texts at the top of the Home, logged with its code only', async (_, error, said) => {
      useCases.takeEscalation.refuse(error);

      await interactions.handle(take('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: said }]);
      expect(logger.warnings).toEqual([{ event: 'slack_action_refused', fields: { code: typeof error === 'string' ? error : error.code } }]);
    });

    it('uses the button value only to name ids: a forged value is parsed, not trusted (the use case decides)', async () => {
      const FORGED = '00000000-0000-7000-8000-0000000000ff';
      useCases.takeEscalation.refuse('ESCALATION_NOT_FOUND');

      await interactions.handle(take('U0ADA', FORGED));

      expect(useCases.takeEscalation.calls).toEqual([{ actor: ADA, escalationId: FORGED }]);
    });

    it('tells a fault at the top of the Home and lets it through for the sink to log', async () => {
      useCases.takeEscalation.execute = () => Promise.reject(new TypeError('mongo down'));

      await expect(interactions.handle(take('U0GRACE'))).rejects.toThrow(TypeError);

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0GRACE', actor: GRACE, hash: undefined, notice: copy.failed }]);
    });
  });

  // ADR-0074 §3, ADR-0066 §1, §7, ADR-0053: «Link to an escalation» from a row of «My tickets».
  describe('«Link to an escalation»', () => {
    const link = (userId: string): HomeInbound => ({ kind: 'HOME_ACTION', userId, triggerId: 'trigger-link', viewId: 'V1', hash: 'h1', action: SlackHomeAction.LINK_TICKET, value: { ticketId: TICKET } });
    const submitted = (userId: string, escalationId: string): HomeInbound => ({ kind: 'HOME_SUBMISSION', userId, view: SlackHomeModal.LINK_TICKET, context: { home: true, ticketId: TICKET }, values: { escalation: escalationId } });
    /** The modal as it was left: the loading one replaced by the escalations or by what to say. */
    const modal = () => asModal(responder.updates.at(-1)?.view);
    const options = () => (modal().blocks.find((block) => block.block_id === 'escalation')?.element?.options ?? []).map((option) => [option.value, option.text.text]);

    // Review finding R3-trigger-window: Slack takes the trigger id for 3 seconds, and reading up to ten pages of «My escalations» can take longer.
    it('opens a loading modal with the trigger id before reading anything, then replaces it by its id and hash', async () => {
      let openedBeforeReading: number | undefined;
      const read = useCases.getTicket.execute;
      useCases.getTicket.execute = (command: unknown) => ((openedBeforeReading = responder.views.length), read(command));

      await interactions.handle(link('U0ADA'));

      expect(openedBeforeReading).toBe(1);
      const loading = asModal(responder.views[0]?.view);
      expect(responder.views[0]?.triggerId).toBe('trigger-link');
      expect(loading.callback_id).toBe(SlackHomeModal.LINK_TICKET);
      expect(loading.title.text).toBe(copy.modal.linkTicket);
      expect(JSON.parse(loading.private_metadata)).toEqual({ home: true, ticketId: TICKET });
      expect(loading.submit).toBeUndefined();
      expect(saidIn(loading)).toBe(copy.modal.loading);
      expect(responder.updates.map(({ viewId, hash }) => ({ viewId, hash }))).toEqual([{ viewId: 'VMODAL1', hash: 'hash-1' }]);
      expect(modal().callback_id).toBe(SlackHomeModal.LINK_TICKET);
    });

    it('offers the open escalations my help desk sees in the ticket\'s product, not those linking it already, by facts alone', async () => {
      useCases.myEscalations.next = Ok({
        items: [
          summary(ESCALATION, { reason: 'Secret reason', summary: 'Secret summary' }),
          summary('00000000-0000-7000-8000-0000000000e3', { productId: OTHER_PRODUCT }),
          summary('00000000-0000-7000-8000-0000000000e4', { ticketIds: [TICKET, THIRD] }),
          summary('00000000-0000-7000-8000-0000000000e5', { state: 'RESOLVED' }),
        ],
        nextCursor: null,
      });

      await interactions.handle(link('U0ADA'));

      expect(useCases.getTicket.calls).toEqual([{ actor: ADA, ticketId: TICKET }]);
      expect(useCases.myEscalations.calls).toEqual([{ actor: ADA, scope: 'all', limit: 100 }]);
      expect(modal().callback_id).toBe(SlackHomeModal.LINK_TICKET);
      expect(JSON.parse(modal().private_metadata)).toEqual({ home: true, ticketId: TICKET });
      expect(modal().submit).toBeDefined();
      expect(options()).toEqual([[ESCALATION, 'IBU-1003 · Facturación · nivel 2 · pendiente']]);
      expect(JSON.stringify(modal())).toContain(copy.modal.linkWarning);
      expect(JSON.stringify(modal())).not.toContain('Secret');
      expect(JSON.stringify(modal())).not.toContain('Raw');
      expect(homes).toEqual([]);
      expect(useCases.linkTicket.calls).toEqual([]);
    });

    it('reads the next pages of «My escalations» while there are more and room for options', async () => {
      useCases.myEscalations.execute = (query: unknown): Promise<never> => {
        useCases.myEscalations.calls.push(query);
        const second = (query as { cursor?: string }).cursor === 'next';
        return Promise.resolve(Ok({ items: [summary(second ? OTHER_ESCALATION : ESCALATION)], nextCursor: second ? null : 'next' }) as never);
      };

      await interactions.handle(link('U0ADA'));

      expect(useCases.myEscalations.calls).toEqual([
        { actor: ADA, scope: 'all', limit: 100 },
        { actor: ADA, scope: 'all', limit: 100, cursor: 'next' },
      ]);
      expect(options().map(([id]) => id)).toEqual([ESCALATION, OTHER_ESCALATION]);
    });

    it('says in the modal and at the top of the Home when there is no open escalation to link the ticket to, with nothing to submit', async () => {
      useCases.myEscalations.next = Ok({ items: [summary(ESCALATION, { productId: OTHER_PRODUCT })], nextCursor: null });

      await interactions.handle(link('U0ADA'));

      expect(saidIn(modal())).toBe(copy.noEscalationToLink);
      expect(modal().submit).toBeUndefined();
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.noEscalationToLink }]);
    });

    it('tells a ticket the agent cannot read with today\'s text, in the modal and at the top of the Home', async () => {
      useCases.getTicket.refuse('TICKET_NOT_FOUND');

      await interactions.handle(link('U0ADA'));

      expect(saidIn(modal())).toBe(copy.errors['TICKET_NOT_FOUND']);
      expect(modal().submit).toBeUndefined();
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.errors['TICKET_NOT_FOUND'] }]);
    });

    it('says the action failed when Slack does not open the modal, and reads nothing', async () => {
      responder.fails = true;

      await interactions.handle(link('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.failed }]);
      expect(nothingExecuted()).toBe(true);
      expect(responder.updates).toEqual([]);
    });

    it('stops when Slack does not replace the loading modal (closed meanwhile): nothing said again, no content logged', async () => {
      responder.updateAnswer = 'CLOSED';

      await interactions.handle(link('U0ADA'));

      expect(responder.views).toHaveLength(1);
      expect(homes).toEqual([]);
      expect(JSON.stringify(logger.lines())).not.toContain('IBU-1003');
    });

    // Review finding R3-silent-update-failure: a modal left loading by a failure (not a closed one) is told at the top of the Home.
    it('says the action failed at the top of the Home when Slack fails to replace the loading modal with the escalations', async () => {
      responder.updateAnswer = 'FAILED';

      await interactions.handle(link('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.failed }]);
    });

    it('keeps the refusal at the top of the Home when Slack fails to replace the loading modal with it', async () => {
      useCases.getTicket.refuse('TICKET_NOT_FOUND');
      responder.updateAnswer = 'FAILED';

      await interactions.handle(link('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.errors['TICKET_NOT_FOUND'] }]);
    });

    it('stays silent when the person closed the modal before what to say replaced it, beyond the Home\'s notice of the outcome', async () => {
      useCases.getTicket.refuse('TICKET_NOT_FOUND');
      responder.updateAnswer = 'CLOSED';

      await interactions.handle(link('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.errors['TICKET_NOT_FOUND'] }]);
    });

    it('says a fault in the modal and at the top of the Home, and lets it through for the sink to log', async () => {
      useCases.myEscalations.execute = () => Promise.reject(new TypeError('mongo down'));

      await expect(interactions.handle(link('U0ADA'))).rejects.toThrow(TypeError);

      expect(saidIn(modal())).toBe(copy.failed);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.failed }]);
    });

    it('links the ticket as the mapped agent when the modal is submitted, and publishes the Home again with the outcome', async () => {
      await interactions.handle(submitted('U0ADA', ESCALATION));

      expect(useCases.linkTicket.calls).toEqual([{ actor: ADA, escalationId: ESCALATION, ticketId: TICKET }]);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.ticketLinked }]);
    });

    it.each([
      ['a ticket that cannot be linked', 'TICKET_NOT_LINKABLE', copy.errors['TICKET_NOT_LINKABLE']],
      ['an agent outside the help desk', 'ESCALATION_ACTION_NOT_ALLOWED', copy.errors['ESCALATION_ACTION_NOT_ALLOWED']],
      ['a closed escalation', new EscalationTransitionNotAllowedError('RETURNED'), copy.escalationClosed],
    ])('tells %s at the top of the Home with today\'s texts, logged with its code only', async (_, error, said) => {
      useCases.linkTicket.refuse(error);

      await interactions.handle(submitted('U0ADA', ESCALATION));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: said }]);
      expect(logger.warnings.map((warning) => warning.event)).toEqual(['slack_action_refused']);
    });

    it.each([
      ['press', link('U0NOBODY')],
      ['submission', submitted('U0NOBODY', ESCALATION)],
    ])('executes nothing for a Slack user who maps to no agent on a %s, and publishes the fixed view', async (_, inbound) => {
      await interactions.handle(inbound);

      expect(nothingExecuted()).toBe(true);
      expect(responder.views).toEqual([]);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined }]);
    });
  });

  // ADR-0074 §3, ADR-0066 §5: «Unlink» from a row of «My escalations» with other linked tickets.
  describe('«Unlink»', () => {
    const unlink = (userId: string): HomeInbound => ({ kind: 'HOME_ACTION', userId, triggerId: 'trigger-unlink', viewId: 'V1', hash: 'h1', action: SlackHomeAction.UNLINK_TICKET, value: { escalationId: ESCALATION } });
    const submitted = (userId: string, ticketId: string): HomeInbound => ({ kind: 'HOME_SUBMISSION', userId, view: SlackHomeModal.UNLINK_TICKET, context: { home: true, escalationId: ESCALATION }, values: { ticket: ticketId } });
    const modal = () => asModal(responder.updates.at(-1)?.view);

    it('opens a loading modal with the trigger id before reading the escalation, then replaces it by its id and hash', async () => {
      let openedBeforeReading: number | undefined;
      const read = useCases.getEscalation.execute;
      useCases.getEscalation.execute = (command: unknown) => ((openedBeforeReading = responder.views.length), read(command));

      await interactions.handle(unlink('U0ADA'));

      expect(openedBeforeReading).toBe(1);
      const loading = asModal(responder.views[0]?.view);
      expect(responder.views[0]?.triggerId).toBe('trigger-unlink');
      expect(loading.callback_id).toBe(SlackHomeModal.UNLINK_TICKET);
      expect(loading.title.text).toBe(copy.modal.unlinkTicket);
      expect(JSON.parse(loading.private_metadata)).toEqual({ home: true, escalationId: ESCALATION });
      expect(loading.submit).toBeUndefined();
      expect(saidIn(loading)).toBe(copy.modal.loading);
      expect(responder.updates.map(({ viewId, hash }) => ({ viewId, hash }))).toEqual([{ viewId: 'VMODAL1', hash: 'hash-1' }]);
    });

    it('asks which linked ticket to unlink, the origin left out, by number and working subject only', async () => {
      await interactions.handle(unlink('U0ADA'));

      expect(useCases.getEscalation.calls).toEqual([{ actor: ADA, escalationId: ESCALATION }]);
      expect(modal().callback_id).toBe(SlackHomeModal.UNLINK_TICKET);
      expect(JSON.parse(modal().private_metadata)).toEqual({ home: true, escalationId: ESCALATION });
      const options = (modal().blocks.find((block) => block.block_id === 'ticket')?.element?.options ?? []).map((option) => [option.value, option.text.text]);
      expect(options).toEqual([
        [SECOND, 'IBU-1002 · Working subject [correo del cliente]'],
        [THIRD, 'IBU-1003'], // no working subject: never the excerpt of a message
      ]);
      const text = JSON.stringify(modal());
      for (const hidden of ['Secret', 'Raw', 'secreto', 'Origin']) expect(text).not.toContain(hidden);
      expect(homes).toEqual([]);
    });

    it('says in the modal and at the top of the Home when only the origin ticket is left, with nothing to submit', async () => {
      useCases.getEscalation.next = Ok({ id: ESCALATION, originTicketId: TICKET, ticketIds: [TICKET], tickets: [{ id: TICKET, number: 'IBU-1001', subject: null, excerpt: '', priority: 'NORMAL' }] });

      await interactions.handle(unlink('U0ADA'));

      expect(saidIn(modal())).toBe(copy.noTicketToUnlink);
      expect(modal().submit).toBeUndefined();
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.noTicketToUnlink }]);
    });

    it.each([
      ['says the action failed', 'the linked tickets', () => undefined, () => copy.failed],
      ['keeps the refusal', 'the refusal', () => useCases.getEscalation.refuse('ESCALATION_NOT_FOUND'), () => copy.errors['ESCALATION_NOT_FOUND']],
    ])('%s at the top of the Home when Slack fails to replace the loading modal with %s', async (_, __, arrange, said) => {
      arrange();
      responder.updateAnswer = 'FAILED';

      await interactions.handle(unlink('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: said() }]);
    });

    it('tells an escalation the agent cannot read with today\'s text, in the modal and at the top of the Home', async () => {
      useCases.getEscalation.refuse('ESCALATION_NOT_FOUND');

      await interactions.handle(unlink('U0ADA'));

      expect(saidIn(modal())).toBe(copy.errors['ESCALATION_NOT_FOUND']);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.errors['ESCALATION_NOT_FOUND'] }]);
    });

    it('unlinks the chosen ticket as the mapped agent when the modal is submitted, and publishes the Home again with the outcome', async () => {
      await interactions.handle(submitted('U0ADA', SECOND));

      expect(useCases.unlinkTicket.calls).toEqual([{ actor: ADA, escalationId: ESCALATION, ticketId: SECOND }]);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.ticketUnlinked }]);
    });

    it('tells a refusal at the top of the Home with today\'s text', async () => {
      useCases.unlinkTicket.refuse('TICKET_NOT_UNLINKABLE');

      await interactions.handle(submitted('U0ADA', TICKET));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: copy.errors['TICKET_NOT_UNLINKABLE'] }]);
    });

    it('executes nothing for a Slack user who maps to no agent', async () => {
      await interactions.handle(submitted('U0NOBODY', SECOND));

      expect(nothingExecuted()).toBe(true);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined }]);
    });
  });
});
