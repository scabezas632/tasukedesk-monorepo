import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { EscalateTicket } from '../../../escalations/application/escalate-ticket.js';
import type { AddEscalationNote, ProvideEscalationInformation, RedirectEscalation, RequestEscalationInformation, ReturnEscalation, TakeEscalation } from '../../../escalations/application/escalation-actions.js';
import type { ListTicketEscalations } from '../../../escalations/application/escalation-queries.js';
import { EscalationTransitionNotAllowedError } from '../../../escalations/domain/escalation.errors.js';
import type { GetStatusCatalog } from '../../../products/application/get-status-catalog.js';
import type { GetWorkflowVersion } from '../../../products/application/get-workflow-version.js';
import type { ListTeams } from '../../../products/application/list-teams.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { AddInternalNote } from '../../../ticketing/application/add-internal-note.js';
import type { AssignTicket } from '../../../ticketing/application/assign-ticket.js';
import type { CancelReplyDelivery } from '../../../ticketing/application/cancel-reply-delivery.js';
import type { GetTicket } from '../../../ticketing/application/get-ticket.js';
import type { ReplyToCustomer } from '../../../ticketing/application/reply-to-customer.js';
import type { SendReplyNow } from '../../../ticketing/application/send-reply-now.js';
import type { TransitionTicket } from '../../../ticketing/application/transition-ticket.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { PublishSlackHome } from '../../application/publish-slack-home.js';
import type { SlackChannelBindings } from '../../application/ports/slack-channels.js';
import type { SlackAck } from '../../application/ports/slack-envelope.js';
import type { ChannelAudiences, SlackNoteEchoes, SlackThreads } from '../../application/ports/slack-threads.js';
import { SlackAction, SlackView } from './slack-actions.js';
import type { ViewContext } from './slack-actions.js';
import { errorTextOf } from './slack-inbound-copy.js';
import type { SlackInboundCopy } from './slack-inbound-copy.js';
import type { InboundEnvelope } from './slack-inbound-payloads.js';
import type { EphemeralTarget, SlackActors, SlackResponder } from './slack-inbound-ports.js';
import { escapeMrkdwn } from '../threads/mrkdwn-thread-composer.js';
import { plainTextOfMrkdwn } from './mrkdwn-text.js';
import { changeStatusModal, escalateModal, fitsMetadata, helpDeskNoteModal, ModalInput, provideInformationModal, redirectEscalationModal, replyComposeModal, replyConfirmModal, requestInformationModal, returnEscalationModal, scheduledReplyBlocks } from './slack-modals.js';
import type { ModalOption } from './slack-modals.js';

type UseCase<T extends { execute(...args: never[]): unknown }> = Pick<T, 'execute'>;

/** The use cases Slack reaches (ADR-0054 §6, ADR-0055 §7): the same ones as the panel, with the same policies. Nothing here decides who may do what. */
export interface SlackInboundUseCases {
  readonly addNote: UseCase<AddInternalNote>;
  readonly assign: UseCase<AssignTicket>;
  readonly transition: UseCase<TransitionTicket>;
  readonly reply: UseCase<ReplyToCustomer>;
  readonly cancelReply: UseCase<CancelReplyDelivery>;
  readonly sendReplyNow: UseCase<SendReplyNow>;
  readonly getTicket: UseCase<GetTicket>;
  readonly escalate: UseCase<EscalateTicket>;
  readonly listEscalations: UseCase<ListTicketEscalations>;
  readonly takeEscalation: UseCase<TakeEscalation>;
  readonly requestInformation: UseCase<RequestEscalationInformation>;
  readonly returnEscalation: UseCase<ReturnEscalation>;
  readonly redirectEscalation: UseCase<RedirectEscalation>;
  readonly addEscalationNote: UseCase<AddEscalationNote>;
  readonly provideInformation: UseCase<ProvideEscalationInformation>;
  readonly listTeams: UseCase<ListTeams>;
  readonly workflowVersion: UseCase<GetWorkflowVersion>;
  readonly statusCatalog: UseCase<GetStatusCatalog>;
}

export interface SlackInboundDeps {
  readonly useCases: SlackInboundUseCases;
  readonly actors: SlackActors;
  readonly audiences: ChannelAudiences;
  readonly threads: Pick<SlackThreads, 'ticketAt'>;
  /** Which teams a channel is for: a thread there is the escalation's (ADR-0056 §3). */
  readonly bindings: Pick<SlackChannelBindings, 'teamsAt'>;
  readonly echoes: SlackNoteEchoes;
  readonly responder: SlackResponder;
  readonly copy: SlackInboundCopy;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** ADR-0074: the Home tab of the installation's organization (Slack is single mode only, ADR-0054), published as the mapped agent. */
  readonly home: { readonly tenantId: TenantId; readonly publish: Pick<PublishSlackHome, 'execute'> };
}

/** ADR-0055 §5: an escalation is open while PENDING, IN_PROGRESS or AWAITING_INFORMATION. */
const OPEN_ESCALATION_STATES = new Set(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
/** ADR-0055 §5: a RESOLVED or RETURNED escalation is closed. */
const CLOSED_ESCALATION_STATES = new Set(['RESOLVED', 'RETURNED']);
/** The most teams a modal offers (one page of the listing; a product has a handful). */
const TEAMS_PAGE = 100;

/** Whose command on an escalation it is (escalation.policy): the team the escalation is at, or another side (the help desk, either side). */
type EscalationSide = 'TARGET_TEAM' | 'OTHER';

type Action = Extract<InboundEnvelope, { kind: 'ACTION' }>;
type HomeEnvelope = Extract<InboundEnvelope, { kind: 'HOME_OPENED' | 'HOME_ACTION' }>;
type Submission = Extract<InboundEnvelope, { kind: 'SUBMISSION' }>;

/** What the status options are read from: the ticket as an agent reads it. */
interface StatusOptionsTicket {
  readonly productId: string;
  readonly workflowVersion: number;
  readonly statusId: string;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** What a person wrote, given back in an ephemeral message: escaped (`escapeMrkdwn`, as "Deshacer" does) and quoted line by line. */
const quoted = (written: string): string =>
  escapeMrkdwn(written)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

/**
 * SP-19 (ADR-0054 §5 and §6, ADR-0055 §7, docs/06): turns what an agent does in Slack into the command of a use case with the agent's `ActorRef`, and tells
 * them the outcome in an ephemeral message. In this order, for every envelope:
 *
 * 1. Golden rule 2: nothing coming from a channel shared with another organization (Slack Connect), or one Slack cannot vouch for, becomes anything at all;
 *    the person is told why. So a thread in an external channel can never turn Slack text into a note, and even less into something customer-facing.
 * 2. Golden rule 3: a Slack user who maps to no active agent is told so, and nothing is executed.
 * 3. The use case decides (golden rules 1 and 9: only the help desk that owns the ticket reaches the customer, through `ReplyToCustomer`); a refusal is told
 *    from its code, never from its message.
 *
 * Opening a modal is only a convenience: the options it offers are read through the same query use cases as the panel, and the submission is decided again by
 * the command's use case. Nothing a person wrote is logged.
 */
export class SlackInboundTranslator {
  constructor(private readonly deps: SlackInboundDeps) {}

  /**
   * What the acknowledgement carries, decided at once and without any I/O (Slack's 3 seconds): the reply modal moves on to its preview, or asks for a text.
   * Every other envelope gets a plain acknowledgement (a modal closes).
   */
  immediate(inbound: InboundEnvelope): SlackAck | undefined {
    if (inbound.kind !== 'SUBMISSION' || inbound.view !== SlackView.REPLY_COMPOSE) return undefined;
    const reply = inbound.values[ModalInput.REPLY_TEXT]?.trim() ?? '';
    if (reply === '') return { response_action: 'errors', errors: { [ModalInput.REPLY_TEXT]: this.deps.copy.modal.replyRequired } };
    const statusId = inbound.values[ModalInput.STATUS];
    const status = statusId === undefined ? undefined : { id: statusId, name: inbound.labels[ModalInput.STATUS] ?? '' };
    const view = replyConfirmModal(this.deps.copy, this.contextOf(inbound), { text: reply, status });
    // Never a confirmation Slack could not carry back: its submission would be dropped as an unknown payload, and the reply lost without a word.
    if (!fitsMetadata(view)) return { response_action: 'errors', errors: { [ModalInput.REPLY_TEXT]: this.deps.copy.modal.replyTooLong } };
    return { response_action: 'update', view };
  }

  /**
   * Does what the envelope asks, out of the acknowledgement. A fault (not a refusal: an unavailable store, a bug) is told to the person, so that nothing
   * fails in silence, and let through for the sink to log. A message in a thread is answered only once it is known to be a ticket's.
   */
  async handle(inbound: InboundEnvelope): Promise<void> {
    if (inbound.kind === 'HOME_OPENED' || inbound.kind === 'HOME_ACTION') return this.home(inbound);
    const answer: { to: EphemeralTarget | undefined } = { to: inbound.kind === 'THREAD_MESSAGE' ? undefined : this.targetOf(inbound) };
    try {
      switch (inbound.kind) {
        case 'THREAD_MESSAGE':
          return await this.note(inbound, answer);
        case 'ACTION':
          return await this.press(inbound);
        case 'SUBMISSION':
          return await this.submit(inbound);
      }
    } catch (error) {
      if (answer.to !== undefined) await this.say(answer.to, this.deps.copy.failed).catch(() => undefined);
      throw error;
    }
  }

  /**
   * ADR-0074 §4, §5: the Home tab was opened, or its Refresh pressed: it is published again, read as the agent the Slack user maps to now, over the view Slack
   * had (its hash). The Home is the person's own view, not a channel, so there is no audience to check (golden rule 2 is about channels) and no ephemeral
   * answer: a Slack user without an agent gets the fixed view, with no data. A fault goes to the sink, which logs its class only.
   */
  private async home(inbound: HomeEnvelope): Promise<void> {
    const actor = await this.deps.actors.actorOf(inbound.userId);
    if (actor === undefined) this.deps.logger.warn('slack_actor_unmapped', {});
    await this.deps.home.publish.execute({ tenantId: this.deps.home.tenantId, slackUserId: inbound.userId, actor, hash: inbound.hash });
  }

  /**
   * ADR-0054 §6: what an agent writes in a ticket's thread is an internal note of the ticket. ADR-0056 §3: in a team's channel, the ticket's thread is the
   * escalation's, and what is written there is a note of the ticket's open escalation at that team (the use case decides who may: the team or the help desk).
   * A channel chosen for a team is the team's, even when it was also chosen for a product. Any other conversation is none of Tasuke's business.
   */
  private async note(inbound: Extract<InboundEnvelope, { kind: 'THREAD_MESSAGE' }>, answer: { to: EphemeralTarget | undefined }): Promise<void> {
    const ticketId = await this.deps.threads.ticketAt(inbound.channelId, inbound.threadTs);
    if (ticketId === undefined) return;
    const to = { channelId: inbound.channelId, userId: inbound.userId, threadTs: inbound.threadTs };
    answer.to = to;
    const actor = await this.actorAt(to);
    if (actor === undefined) return;
    const { copy } = this.deps;
    const written = plainTextOfMrkdwn(inbound.text);
    if (written !== '') {
      const body = inbound.files > 0 ? `${written}\n\n${copy.attachmentsMark(inbound.files)}` : written;
      const teams = await this.deps.bindings.teamsAt(inbound.channelId);
      const noteId = teams.length > 0 ? await this.escalationNote(to, actor, ticketId, teams, body) : await this.ticketNote(to, actor, ticketId, body);
      if (noteId === undefined) return;
      await this.deps.echoes.remember(noteId, inbound.channelId, this.deps.clock.now());
    }
    if (inbound.files > 0) await this.say(to, copy.attachmentsNotImported(inbound.files));
  }

  /** The id of the internal note of the ticket, or `undefined` once the refusal was told. */
  private async ticketNote(to: EphemeralTarget, actor: AgentActorRef, ticketId: string, body: string): Promise<string | undefined> {
    const added = await this.deps.useCases.addNote.execute({ actor, ticketId, body });
    if (added.isErr()) {
      await this.refuse(to, added.unwrapErr());
      return undefined;
    }
    return added.unwrap().messageId;
  }

  /** The id of the note of the ticket's open escalation at one of the channel's teams, or `undefined` once the refusal (or its absence) was told. */
  private async escalationNote(to: EphemeralTarget, actor: AgentActorRef, ticketId: string, teams: readonly string[], body: string): Promise<string | undefined> {
    const listed = await this.deps.useCases.listEscalations.execute({ actor, ticketId });
    if (listed.isErr()) {
      await this.refuse(to, listed.unwrapErr());
      return undefined;
    }
    const open = listed.unwrap().find((row) => teams.includes(row.teamId) && OPEN_ESCALATION_STATES.has(row.state));
    if (open === undefined) {
      await this.say(to, this.deps.copy.noEscalationForNote);
      return undefined;
    }
    const added = await this.deps.useCases.addEscalationNote.execute({ actor, escalationId: open.id, body });
    if (added.isErr()) {
      await this.refuse(to, added.unwrapErr(), this.escalationRefusalText(added.unwrapErr(), 'OTHER'));
      return undefined;
    }
    return added.unwrap().noteId;
  }

  private async press(inbound: Action): Promise<void> {
    const to = { channelId: inbound.channelId, userId: inbound.userId, threadTs: inbound.threadTs };
    const actor = await this.actorAt(to);
    if (actor === undefined) return;
    const { useCases, copy } = this.deps;
    const ticketId = inbound.value.ticketId;
    const context: ViewContext = { ticketId, channelId: inbound.channelId, threadTs: inbound.threadTs };
    switch (inbound.action) {
      case SlackAction.TAKE_TICKET:
        return this.outcome(to, await useCases.assign.execute({ actor, ticketId, assigneeId: actor.agentId }), copy.took);
      case SlackAction.ESCALATE: {
        const ticket = await this.agentTicket(to, actor, ticketId);
        if (ticket === undefined) return;
        const teams = await this.specialistTeams(to, actor, ticket.productId, undefined);
        if (teams !== undefined) await this.deps.responder.openView(inbound.triggerId, escalateModal(copy, context, teams));
        return;
      }
      case SlackAction.CHANGE_STATUS: {
        const ticket = await this.agentTicket(to, actor, ticketId);
        if (ticket === undefined) return;
        const statuses = await this.statusOptions(to, actor, ticket);
        if (statuses === undefined) return;
        if (statuses.length === 0) return this.say(to, copy.noTransitions);
        await this.deps.responder.openView(inbound.triggerId, changeStatusModal(copy, context, statuses));
        return;
      }
      case SlackAction.REPLY:
        await this.openReply(inbound, to, actor, context);
        return;
      case SlackAction.UNDO_REPLY:
        return this.undo(inbound, to, actor, context);
      case SlackAction.SEND_REPLY_NOW:
        return this.outcome(to, await useCases.sendReplyNow.execute({ actor, ticketId, messageId: inbound.value.messageId ?? '' }), copy.replySentNow);
      case SlackAction.TAKE_ESCALATION: {
        const escalation = await this.openEscalationOf(to, actor, inbound);
        if (escalation === undefined) return;
        return this.escalationOutcome(to, await useCases.takeEscalation.execute({ actor, escalationId: escalation.id }), copy.escalationTaken, 'TARGET_TEAM');
      }
      case SlackAction.REQUEST_INFORMATION:
      case SlackAction.RETURN_ESCALATION:
      case SlackAction.REDIRECT_ESCALATION:
        return this.openEscalationModal(inbound, to, actor, context);
      case SlackAction.ADD_ESCALATION_NOTE:
      case SlackAction.PROVIDE_ESCALATION_INFORMATION:
        return this.openHelpDeskModal(inbound, to, actor, context);
    }
  }

  private async submit(inbound: Submission): Promise<void> {
    if (inbound.view === SlackView.REPLY_COMPOSE) return; // answered in the acknowledgement: its preview
    const context = this.contextOf(inbound);
    const to = { channelId: context.channelId, userId: inbound.userId, threadTs: context.threadTs };
    const actor = await this.actorAt(to);
    if (actor === undefined) return;
    const { useCases, copy } = this.deps;
    const value = (input: string): string => inbound.values[input] ?? '';
    const ticketId = context.ticketId;
    const escalationId = context.escalationId ?? '';
    switch (inbound.view) {
      case SlackView.ESCALATE:
        return this.outcome(to, await useCases.escalate.execute({ actor, ticketId, teamId: value(ModalInput.TEAM), reason: value(ModalInput.REASON), summary: value(ModalInput.SUMMARY) }), copy.escalated);
      case SlackView.CHANGE_STATUS:
        return this.outcome(to, await useCases.transition.execute({ actor, ticketId, toStatusId: value(ModalInput.STATUS) }), copy.statusChanged);
      case SlackView.REPLY_CONFIRM:
        return this.sendReply(to, actor, inbound);
      case SlackView.REQUEST_INFORMATION:
        return this.askHelpDesk(to, actor, escalationId, value(ModalInput.QUESTION));
      case SlackView.RETURN_ESCALATION:
        return this.escalationOutcome(to, await useCases.returnEscalation.execute({ actor, escalationId, reason: value(ModalInput.REASON) }), copy.escalationReturned, 'TARGET_TEAM');
      case SlackView.REDIRECT_ESCALATION:
        return this.escalationOutcome(
          to,
          await useCases.redirectEscalation.execute({ actor, escalationId, teamId: value(ModalInput.TEAM), reason: value(ModalInput.REASON) }),
          copy.escalationRedirected,
          'TARGET_TEAM',
        );
      case SlackView.ADD_ESCALATION_NOTE:
        return this.escalationOutcome(to, await useCases.addEscalationNote.execute({ actor, escalationId: value(ModalInput.ESCALATION), body: value(ModalInput.NOTE) }), copy.escalationNoteAdded, 'OTHER');
      case SlackView.PROVIDE_ESCALATION_INFORMATION:
        return this.escalationOutcome(to, await useCases.provideInformation.execute({ actor, escalationId: value(ModalInput.ESCALATION), answer: value(ModalInput.ANSWER) }), copy.informationProvided, 'OTHER');
    }
  }

  /**
   * "Responder al cliente": the modal, for a member of the help desk that owns the ticket; a specialist is told to leave a note instead (docs/06). `true`
   * once the modal opened.
   */
  private async openReply(inbound: Action, to: EphemeralTarget, actor: AgentActorRef, context: ViewContext, initialText?: string): Promise<boolean> {
    const ticket = await this.agentTicket(to, actor, inbound.value.ticketId);
    if (ticket === undefined) return false;
    if (ticket.escalationAccess === true || !actor.teamIds.includes(ticket.ownerTeamId)) {
      await this.say(to, this.deps.copy.specialistReply);
      return false;
    }
    const statuses = (await this.statusOptions(undefined, actor, ticket)) ?? [];
    return this.deps.responder.openView(inbound.triggerId, replyComposeModal(this.deps.copy, { ...context, contactName: ticket.contact.displayName }, statuses, initialText));
  }

  /**
   * "Deshacer" (ADR-0008): the author cancels it while it waits, and gets the modal back with the text to fix it. Slack's trigger id lives about 3 seconds,
   * so the modal opens before anything is said; when it cannot open, the text is handed back in an ephemeral message instead, so it is never lost.
   */
  private async undo(inbound: Action, to: EphemeralTarget, actor: AgentActorRef, context: ViewContext): Promise<void> {
    const cancelled = await this.deps.useCases.cancelReply.execute({ actor, ticketId: inbound.value.ticketId, messageId: inbound.value.messageId ?? '' });
    if (cancelled.isErr()) return this.refuse(to, cancelled.unwrapErr());
    const text = cancelled.unwrap().body;
    const opened = await this.openReply(inbound, to, actor, context, text);
    await this.say(to, opened ? this.deps.copy.replyUndone : this.deps.copy.replyUndoneText(escapeMrkdwn(text)));
  }

  /**
   * The confirmed reply (golden rules 1 and 4): `ReplyToCustomer` schedules it with the product's undo window; the optional status change follows only when
   * it was scheduled. The ephemeral answer carries "Deshacer" and "Enviar ahora" bound to that reply; every side effect waits for its delivery.
   */
  private async sendReply(to: EphemeralTarget, actor: AgentActorRef, inbound: Submission): Promise<void> {
    const { useCases, copy, clock } = this.deps;
    const ticketId = inbound.context.ticketId;
    const scheduled = await useCases.reply.execute({ actor, ticketId, body: text(inbound.context['replyText']) ?? '' });
    if (scheduled.isErr()) return this.refuse(to, scheduled.unwrapErr());
    const { messageId, sendAt } = scheduled.unwrap();
    const seconds = Math.max(0, Math.ceil((sendAt.getTime() - clock.now().getTime()) / 1000));
    if (seconds === 0) await this.say(to, copy.replySent);
    else {
      const notice = copy.replyScheduled(seconds, text(inbound.context['contactName']));
      await this.deps.responder.ephemeral(to, { text: notice, blocks: scheduledReplyBlocks(copy, notice, { ticketId, messageId }) });
    }
    const statusId = text(inbound.context['statusId']);
    if (statusId === undefined) return;
    const moved = await useCases.transition.execute({ actor, ticketId, toStatusId: statusId });
    if (moved.isErr()) {
      this.deps.logger.warn('slack_action_refused', { code: moved.unwrapErr().code });
      await this.say(to, `${copy.replyStatusFailed} ${errorTextOf(copy, moved.unwrapErr().code)}`);
    }
  }

  /**
   * "Solicitar información" submitted (ADR-0055 §4). A refusal (the escalation changed since the modal opened, the limit of questions...) gives the question
   * back, quoted, so that what the specialist typed is never lost.
   */
  private async askHelpDesk(to: EphemeralTarget, actor: AgentActorRef, escalationId: string, question: string): Promise<void> {
    const asked = await this.deps.useCases.requestInformation.execute({ actor, escalationId, question });
    if (asked.isOk()) return this.say(to, this.deps.copy.informationRequested);
    const error = asked.unwrapErr();
    const said = this.escalationRefusalText(error, 'TARGET_TEAM');
    return this.refuse(to, error, question.trim() === '' ? said : `${said}\n${this.deps.copy.questionNotSent(quoted(question))}`);
  }

  private async openEscalationModal(inbound: Action, to: EphemeralTarget, actor: AgentActorRef, context: ViewContext): Promise<void> {
    const escalation = await this.openEscalationOf(to, actor, inbound);
    if (escalation === undefined) return;
    const { copy, responder } = this.deps;
    const withEscalation = { ...context, escalationId: escalation.id };
    if (inbound.action === SlackAction.REQUEST_INFORMATION) {
      // Only an escalation the team works (IN_PROGRESS) takes a question: on any other the modal would only collect a question bound to be refused.
      if (escalation.state !== 'IN_PROGRESS') return this.say(to, this.stateRefusalText(escalation.state, 'TARGET_TEAM') ?? errorTextOf(copy, 'INVALID_ESCALATION_TRANSITION'));
      await responder.openView(inbound.triggerId, requestInformationModal(copy, withEscalation));
      return;
    }
    if (inbound.action === SlackAction.RETURN_ESCALATION) {
      await responder.openView(inbound.triggerId, returnEscalationModal(copy, withEscalation));
      return;
    }
    const teams = await this.specialistTeams(to, actor, escalation.productId, escalation.teamId);
    if (teams !== undefined) await responder.openView(inbound.triggerId, redirectEscalationModal(copy, withEscalation, teams));
  }

  /**
   * ADR-0056 §4: the help desk's buttons on an escalation step in the ticket's thread. The modal offers the escalations of the ticket the agent reads that are
   * still open (to answer: those waiting for the help desk), each with its team and state, and chooses the one of the step while it is still offered. Whether
   * the agent may is the use case's to decide when the modal is submitted.
   */
  private async openHelpDeskModal(inbound: Action, to: EphemeralTarget, actor: AgentActorRef, context: ViewContext): Promise<void> {
    const { useCases, copy, responder } = this.deps;
    const answer = inbound.action === SlackAction.PROVIDE_ESCALATION_INFORMATION;
    const listed = await useCases.listEscalations.execute({ actor, ticketId: inbound.value.ticketId });
    if (listed.isErr()) return this.refuse(to, listed.unwrapErr());
    const eligible = listed.unwrap().filter((row) => (answer ? row.state === 'AWAITING_INFORMATION' : OPEN_ESCALATION_STATES.has(row.state)));
    const first = eligible[0];
    if (first === undefined) return this.say(to, answer ? copy.noPendingQuestion : copy.noOpenEscalation);
    const teams = await useCases.listTeams.execute({ actor, productId: first.productId, limit: TEAMS_PAGE });
    const names = new Map(teams.isOk() ? teams.unwrap().items.map((team) => [team.id, team.name]) : []);
    const optionOf = (row: typeof first): ModalOption => ({ id: row.id, name: `${names.get(row.teamId) ?? '—'} · ${copy.escalationState[row.state] ?? row.state}` });
    const options = eligible.map(optionOf);
    const initial = optionOf(eligible.find((row) => row.id === inbound.value.escalationId) ?? first);
    const where: ViewContext = { ticketId: context.ticketId, channelId: context.channelId, ...(context.threadTs === undefined ? {} : { threadTs: context.threadTs }) };
    await responder.openView(inbound.triggerId, answer ? provideInformationModal(copy, where, options, initial) : helpDeskNoteModal(copy, where, options, initial));
  }

  /** The open escalation of the ticket at the team whose channel the button is in (its value names the team). */
  private async openEscalationOf(to: EphemeralTarget, actor: AgentActorRef, inbound: Action): Promise<{ readonly id: string; readonly productId: string; readonly teamId: string; readonly state: string } | undefined> {
    const listed = await this.deps.useCases.listEscalations.execute({ actor, ticketId: inbound.value.ticketId });
    if (listed.isErr()) {
      await this.refuse(to, listed.unwrapErr());
      return undefined;
    }
    const open = listed.unwrap().find((row) => row.teamId === inbound.value.teamId && OPEN_ESCALATION_STATES.has(row.state));
    if (open === undefined) await this.say(to, this.deps.copy.noEscalation);
    return open;
  }

  /** The ticket as an agent reads it, or `undefined` once the refusal was told (a view that is not an agent's is told as not found). */
  private async agentTicket(to: EphemeralTarget, actor: AgentActorRef, ticketId: string) {
    const read = await this.deps.useCases.getTicket.execute({ actor, ticketId });
    if (read.isErr()) {
      await this.refuse(to, read.unwrapErr());
      return undefined;
    }
    const ticket = read.unwrap();
    if (ticket.viewer === 'AGENT') return ticket;
    await this.say(to, errorTextOf(this.deps.copy, 'TICKET_NOT_FOUND'));
    return undefined;
  }

  /** The specialist teams (level 2 or more, ADR-0025) of the product, but `except`; `undefined` once a refusal or their absence was told. */
  private async specialistTeams(to: EphemeralTarget, actor: AgentActorRef, productId: string, except: string | undefined): Promise<ModalOption[] | undefined> {
    const listed = await this.deps.useCases.listTeams.execute({ actor, productId, limit: TEAMS_PAGE });
    if (listed.isErr()) {
      await this.refuse(to, listed.unwrapErr());
      return undefined;
    }
    const teams = listed.unwrap().items.filter((team) => team.level >= 2 && team.id !== except).map((team) => ({ id: team.id, name: team.name }));
    if (teams.length > 0) return teams;
    await this.say(to, this.deps.copy.noTeams);
    return undefined;
  }

  /**
   * The statuses the ticket may move to from where it is, by its workflow VERSION (ADR-0027, ADR-0038), without archived ones: what the panel offers. The
   * conditions and validators of each edge are the use case's to check. `to` absent: a refusal is not told (the reply modal opens without the select).
   */
  private async statusOptions(to: EphemeralTarget | undefined, actor: AgentActorRef, ticket: StatusOptionsTicket): Promise<ModalOption[] | undefined> {
    const { useCases } = this.deps;
    const fail = async (error: DomainError): Promise<undefined> => {
      if (to !== undefined) await this.refuse(to, error);
      return undefined;
    };
    const [version, catalog] = await Promise.all([
      useCases.workflowVersion.execute({ actor, productId: ticket.productId, number: String(ticket.workflowVersion) }),
      useCases.statusCatalog.execute({ actor, productId: ticket.productId }),
    ]);
    if (version.isErr()) return fail(version.unwrapErr());
    if (catalog.isErr()) return fail(catalog.unwrapErr());
    const names = new Map(catalog.unwrap().statuses.filter((status) => !status.archived).map((status) => [status.id, status.name]));
    const options = new Map<string, ModalOption>();
    for (const edge of version.unwrap().transitions) {
      const name = names.get(edge.toStatusId);
      if (edge.fromStatusId === ticket.statusId && name !== undefined) options.set(edge.toStatusId, { id: edge.toStatusId, name });
    }
    return [...options.values()];
  }

  /** Golden rules 2 and 3, before anything: an internal channel, and an active agent. `undefined` once the person was told why not. */
  private async actorAt(to: EphemeralTarget): Promise<AgentActorRef | undefined> {
    const audience = await this.deps.audiences.audienceOf(to.channelId);
    if (audience === undefined) {
      await this.say(to, this.deps.copy.slackUnavailable);
      return undefined;
    }
    if (audience === 'EXTERNAL') {
      this.deps.logger.info('slack_external_channel_refused', { channelId: to.channelId });
      await this.say(to, this.deps.copy.external);
      return undefined;
    }
    const actor = await this.deps.actors.actorOf(to.userId);
    if (actor === undefined) {
      this.deps.logger.warn('slack_actor_unmapped', {});
      await this.say(to, this.deps.copy.unmapped);
    }
    return actor;
  }

  /** Who is answered about an action or a submission: the person, in the thread they acted in. */
  private targetOf(inbound: Action | Submission): EphemeralTarget {
    if (inbound.kind === 'ACTION') return { channelId: inbound.channelId, userId: inbound.userId, threadTs: inbound.threadTs };
    return { channelId: inbound.context.channelId, userId: inbound.userId, threadTs: inbound.context.threadTs };
  }

  private contextOf(inbound: Submission): ViewContext & { readonly contactName?: string } {
    const { ticketId, channelId, threadTs, escalationId } = inbound.context;
    const contactName = text(inbound.context['contactName']);
    return { ticketId, channelId, ...(threadTs === undefined ? {} : { threadTs }), ...(escalationId === undefined ? {} : { escalationId }), ...(contactName === undefined ? {} : { contactName }) };
  }

  private async outcome(to: EphemeralTarget, result: Result<unknown, DomainError>, done: string): Promise<void> {
    if (result.isErr()) return this.refuse(to, result.unwrapErr());
    await this.say(to, done);
  }

  /** The outcome of a command on an escalation: a refusal says why when its code and state tell it (`escalationRefusalText`). */
  private async escalationOutcome(to: EphemeralTarget, result: Result<unknown, DomainError>, done: string, side: EscalationSide): Promise<void> {
    if (result.isErr()) return this.refuse(to, result.unwrapErr(), this.escalationRefusalText(result.unwrapErr(), side));
    await this.say(to, done);
  }

  /**
   * Why an escalation command was refused, from what the use case answered and never beyond it: a refused command of the team the escalation is at
   * (escalation.policy, `TARGET_TEAM`) means the agent is not a member of it; the state machine names the state it refused in (an escalation nobody took yet,
   * or a closed one). Anything else is told from its code. The same buttons show for everyone in the channel, so the reason is the only guide.
   */
  private escalationRefusalText(error: DomainError, side: EscalationSide): string {
    const { copy } = this.deps;
    if (side === 'TARGET_TEAM' && error.code === 'ESCALATION_ACTION_NOT_ALLOWED') return copy.escalationNotTargetMember;
    return (error instanceof EscalationTransitionNotAllowedError ? this.stateRefusalText(error.state, side) : undefined) ?? errorTextOf(copy, error.code);
  }

  /** Why an escalation in `state` refuses a command, when the state tells it: a closed one, or (for the team it is at) one nobody took yet. */
  private stateRefusalText(state: string, side: EscalationSide): string | undefined {
    const { copy } = this.deps;
    if (CLOSED_ESCALATION_STATES.has(state)) return copy.escalationClosed;
    if (side === 'TARGET_TEAM' && state === 'PENDING') return copy.escalationNotTaken;
    return undefined;
  }

  /** A refusal, told from its code (errors-and-results): never the error's message. */
  private async refuse(to: EphemeralTarget, error: DomainError, said: string = errorTextOf(this.deps.copy, error.code)): Promise<void> {
    this.deps.logger.warn('slack_action_refused', { code: error.code });
    await this.say(to, said);
  }

  private say(to: EphemeralTarget, message: string): Promise<void> {
    return this.deps.responder.ephemeral(to, { text: message });
  }
}
