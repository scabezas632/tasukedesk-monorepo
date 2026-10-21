import type { TakeEscalation } from '../../../escalations/application/escalation-actions.js';
import type { EscalationSummaryRow, GetEscalation, ListMyHelpDeskEscalations } from '../../../escalations/application/escalation-queries.js';
import type { LinkTicketToEscalation } from '../../../escalations/application/link-ticket-to-escalation.js';
import type { UnlinkTicketFromEscalation } from '../../../escalations/application/unlink-ticket-from-escalation.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { ListTeams } from '../../../products/application/list-teams.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { GetTicket } from '../../../ticketing/application/get-ticket.js';
import type { SlackHomeViewers } from '../../application/ports/slack-home.js';
import type { SlackBlock, TicketDigests } from '../../application/ports/slack-threads.js';
import type { PublishSlackHome } from '../../application/publish-slack-home.js';
import { escalationRefusalTextOf } from './escalation-refusals.js';
import { SlackHomeAction, SlackHomeModal } from './slack-actions.js';
import type { HomeViewContext } from './slack-actions.js';
import { errorTextOf } from './slack-inbound-copy.js';
import type { SlackInboundCopy } from './slack-inbound-copy.js';
import type { InboundEnvelope } from './slack-inbound-payloads.js';
import type { SlackActors, SlackResponder, ViewUpdateOutcome } from './slack-inbound-ports.js';
import { fitsMetadata, homeLoadingModal, homeNoticeModal, linkTicketModal, ModalInput, unlinkTicketModal } from './slack-modals.js';
import type { ModalOption } from './slack-modals.js';

type UseCase<T extends { execute(...args: never[]): unknown }> = Pick<T, 'execute'>;

/** What comes in from the Home tab: its opening, a press of one of its buttons and the submission of one of its modals. */
export type HomeInbound = Extract<InboundEnvelope, { kind: 'HOME_OPENED' | 'HOME_ACTION' | 'HOME_SUBMISSION' }>;

/** The use cases the Home's actions reach (ADR-0074 §3): the panel's own, with the same policies. Nothing here decides who may do what. */
export interface SlackHomeUseCases {
  readonly takeEscalation: UseCase<TakeEscalation>;
  readonly getTicket: UseCase<GetTicket>;
  readonly listTeams: UseCase<ListTeams>;
  readonly myEscalations: UseCase<ListMyHelpDeskEscalations>;
  readonly getEscalation: UseCase<GetEscalation>;
  readonly linkTicket: UseCase<LinkTicketToEscalation>;
  readonly unlinkTicket: UseCase<UnlinkTicketFromEscalation>;
}

export interface SlackHomeInteractionsDeps {
  /** The installation's organization (Slack is single mode only, ADR-0054). */
  readonly tenantId: TenantId;
  readonly actors: SlackActors;
  readonly publish: Pick<PublishSlackHome, 'execute'>;
  readonly useCases: SlackHomeUseCases;
  /** Opens the Home's modals for the press that carries the trigger id, loading, and replaces them once their options are read. */
  readonly responder: Pick<SlackResponder, 'openView' | 'updateView'>;
  /** What the internal threads say of a ticket: its working subject with the contact's exact e-mail replaced (ADR-0070 §6). */
  readonly digests: Pick<TicketDigests, 'ticketOf'>;
  /** Today's texts of SP-19: what an agent is told of an outcome or a refusal anywhere in Slack. */
  readonly copy: SlackInboundCopy;
  /** ADR-0074 §5: who opened the Home lately, the only ones republished when something of theirs changes. */
  readonly viewers: Pick<SlackHomeViewers, 'opened' | 'forget'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/** Slack's most options of a select, and the most pages of «Mis derivaciones» read to fill it (100 rows each). */
const MAX_OPTIONS = 100;
const MAX_PAGES = 10;
/** ADR-0055 §5: an escalation is open while PENDING, IN_PROGRESS or AWAITING_INFORMATION. */
const OPEN_ESCALATION_STATES = new Set(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);

/**
 * ADR-0074 §3-§5: what an agent does in their Home tab. The Home is the person's own view, not a channel, so there is no audience to check (golden rule 2 is
 * about channels): the Slack user is mapped to their agent now (golden rules 3 and 9), and a Slack user without one gets the fixed view, with nothing executed.
 * An action goes to the panel's use case with the mapped agent, which decides. There is no channel for an ephemeral answer, and a modal is closed by its
 * acknowledgement before its use case runs, so the outcome (done, or today's text of the refusal) is said at the top of the Home, published again right away
 * for that agent and read as them. Nothing here reaches the customer: the ADR-0053 notice a link may schedule is the system's, through its own port.
 */
export class SlackHomeInteractions {
  constructor(private readonly deps: SlackHomeInteractionsDeps) {}

  async handle(inbound: HomeInbound): Promise<void> {
    const actor = await this.deps.actors.actorOf(inbound.userId);
    if (actor === undefined) {
      this.deps.logger.warn('slack_actor_unmapped', {});
      // Nothing of theirs is republished until they open it again as an agent.
      await this.bookkeeping('forget', () => this.deps.viewers.forget(inbound.userId));
      // Opened or Refresh: over the view Slack had; an action: the fixed view, read now.
      const refreshed = inbound.kind === 'HOME_OPENED' || (inbound.kind === 'HOME_ACTION' && inbound.action === SlackHomeAction.REFRESH);
      return this.publish(inbound.userId, undefined, refreshed ? inbound.hash : undefined);
    }
    if (inbound.kind === 'HOME_OPENED') {
      await this.bookkeeping('opened', () => this.deps.viewers.opened(inbound.userId, actor.agentId, this.deps.clock.now()));
      return this.publish(inbound.userId, actor, inbound.hash);
    }
    if (inbound.kind === 'HOME_SUBMISSION') return this.acted(inbound.userId, actor, () => this.submitted(inbound, actor));
    const { value, triggerId } = inbound;
    switch (inbound.action) {
      case SlackHomeAction.REFRESH:
        return this.publish(inbound.userId, actor, inbound.hash);
      case SlackHomeAction.TAKE_ESCALATION:
        return this.acted(inbound.userId, actor, () => this.take(actor, value.escalationId ?? ''));
      case SlackHomeAction.LINK_TICKET:
        return this.acted(inbound.userId, actor, () => this.openLink(actor, triggerId, value.ticketId ?? ''));
      case SlackHomeAction.UNLINK_TICKET:
        return this.acted(inbound.userId, actor, () => this.openUnlink(actor, triggerId, value.escalationId ?? ''));
    }
  }

  /** ADR-0074 §3, ADR-0055 §1: «Take escalation», for an active member of the team of the current leg (TakeEscalation decides). */
  private async take(actor: AgentActorRef, escalationId: string): Promise<string> {
    const { useCases, copy } = this.deps;
    const taken = await useCases.takeEscalation.execute({ actor, escalationId });
    return taken.isOk() ? copy.escalationTaken : this.refused(taken.unwrapErr(), escalationRefusalTextOf(copy, taken.unwrapErr(), 'TARGET_TEAM'));
  }

  /** ADR-0074 §3: «Vincular a una derivación», loading at once, then the escalations to choose from (or what to say instead). */
  private openLink(actor: AgentActorRef, triggerId: string, ticketId: string): Promise<string | undefined> {
    return this.loaded(triggerId, SlackHomeModal.LINK_TICKET, { home: true, ticketId }, () => this.linkModal(actor, ticketId));
  }

  /**
   * ADR-0074 §3, ADR-0066 §7: the modal of the open escalations the agent's help desk sees in «Mis derivaciones» («Todas»), of the ticket's product, but those
   * linking it already, each named by facts (its first ticket's number, team, level and state), never by its texts; or what to say when there is none.
   */
  private async linkModal(actor: AgentActorRef, ticketId: string): Promise<SlackBlock | string> {
    const { useCases, copy } = this.deps;
    const read = await useCases.getTicket.execute({ actor, ticketId });
    if (read.isErr()) return this.refused(read.unwrapErr(), errorTextOf(copy, read.unwrapErr().code));
    const ticket = read.unwrap();
    if (ticket.viewer !== 'AGENT') return errorTextOf(copy, 'TICKET_NOT_FOUND');
    const escalations = await this.linkableEscalations(actor, ticket.id, ticket.productId);
    if (typeof escalations === 'string') return escalations;
    if (escalations.length === 0) return copy.noEscalationToLink;
    const teams = await useCases.listTeams.execute({ actor, productId: ticket.productId, limit: MAX_OPTIONS });
    const names = new Map(teams.isOk() ? teams.unwrap().items.map((team) => [team.id, team.name]) : []);
    const options = escalations.map(
      (row): ModalOption => ({
        id: row.id,
        name: [row.tickets[0]?.number ?? '—', names.get(row.teamId) ?? copy.modal.unknownTeam, copy.modal.level(row.level), copy.escalationState[row.state] ?? row.state].join(' · '),
      }),
    );
    return linkTicketModal(copy, { home: true, ticketId: ticket.id }, options);
  }

  /** The open escalations of «Mis derivaciones» of `productId` not linking the ticket, at most one select's worth; a refusal's text when they cannot be read. */
  private async linkableEscalations(actor: AgentActorRef, ticketId: string, productId: string): Promise<EscalationSummaryRow[] | string> {
    const found: EscalationSummaryRow[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && found.length < MAX_OPTIONS; page += 1) {
      const read = await this.deps.useCases.myEscalations.execute({ actor, scope: 'all', limit: MAX_OPTIONS, ...(cursor === undefined ? {} : { cursor }) });
      if (read.isErr()) return this.refused(read.unwrapErr(), errorTextOf(this.deps.copy, read.unwrapErr().code));
      const { items, nextCursor } = read.unwrap();
      found.push(...items.filter((row) => row.productId === productId && OPEN_ESCALATION_STATES.has(row.state) && !row.ticketIds.includes(ticketId)));
      if (nextCursor === null) break;
      cursor = nextCursor;
    }
    return found.slice(0, MAX_OPTIONS);
  }

  /** ADR-0074 §3: «Desvincular», loading at once, then the linked tickets to choose from (or what to say instead). */
  private openUnlink(actor: AgentActorRef, triggerId: string, escalationId: string): Promise<string | undefined> {
    return this.loaded(triggerId, SlackHomeModal.UNLINK_TICKET, { home: true, escalationId }, () => this.unlinkModal(actor, escalationId));
  }

  /**
   * ADR-0074 §3, ADR-0066 §5: the modal of the escalation's linked tickets the agent reads, but the one it was opened with (never unlinked), each by its number
   * and working subject (from the threads' digest, never a message's text); or what to say when there is none.
   */
  private async unlinkModal(actor: AgentActorRef, escalationId: string): Promise<SlackBlock | string> {
    const { useCases, copy, digests } = this.deps;
    const read = await useCases.getEscalation.execute({ actor, escalationId });
    if (read.isErr()) return this.refused(read.unwrapErr(), errorTextOf(copy, read.unwrapErr().code));
    const escalation = read.unwrap();
    const linked = escalation.tickets.filter((ticket) => ticket.id !== escalation.originTicketId);
    if (linked.length === 0) return copy.noTicketToUnlink;
    const options = await Promise.all(
      linked.map(async (ticket): Promise<ModalOption> => {
        const digest = ticket.subject === null ? undefined : await digests.ticketOf(ticket.id);
        const number = digest?.number ?? ticket.number;
        return { id: ticket.id, name: digest?.subject == null ? number : `${number} · ${digest.subject}` };
      }),
    );
    return unlinkTicketModal(copy, { home: true, escalationId: escalation.id }, options);
  }

  /** A modal submitted: the link or the unlink, with the ids its metadata kept and the option chosen; the use case decides. */
  private async submitted(inbound: Extract<HomeInbound, { kind: 'HOME_SUBMISSION' }>, actor: AgentActorRef): Promise<string> {
    const { useCases, copy } = this.deps;
    const { context, values } = inbound;
    switch (inbound.view) {
      case SlackHomeModal.LINK_TICKET: {
        const linked = await useCases.linkTicket.execute({ actor, escalationId: values[ModalInput.ESCALATION] ?? '', ticketId: context.ticketId ?? '' });
        return linked.isOk() ? copy.ticketLinked : this.refused(linked.unwrapErr(), escalationRefusalTextOf(copy, linked.unwrapErr(), 'OTHER'));
      }
      case SlackHomeModal.UNLINK_TICKET: {
        const unlinked = await useCases.unlinkTicket.execute({ actor, escalationId: context.escalationId ?? '', ticketId: values[ModalInput.TICKET] ?? '' });
        return unlinked.isOk() ? copy.ticketUnlinked : this.refused(unlinked.unwrapErr(), escalationRefusalTextOf(copy, unlinked.unwrapErr(), 'OTHER'));
      }
    }
  }

  /**
   * Review finding R3-trigger-window: Slack takes the trigger id for 3 seconds, and the reads behind a modal's options may take longer, so the modal opens
   * first, loading, and is replaced by its id and hash once `read` answers. What `read` says instead of a modal (a refusal, nothing to choose) or a fault is
   * shown in it with nothing to submit, and answered to be said at the top of the Home as before. A loading modal that does not open is said there too, with
   * nothing read. A replacement is logged by the responder with its code when Slack refuses it: a modal the person closed (or that changed meanwhile) stops
   * there in silence; any other failure leaves the modal loading, so the Home says the action failed, or keeps the refusal it already says (review finding
   * R3-silent-update-failure).
   */
  private async loaded(triggerId: string, view: SlackHomeModal, context: HomeViewContext, read: () => Promise<SlackBlock | string>): Promise<string | undefined> {
    const { copy, responder } = this.deps;
    const opened = await responder.openView(triggerId, homeLoadingModal(copy, view, context));
    if (!opened.opened) return copy.failed;
    const replace = (next: SlackBlock): Promise<ViewUpdateOutcome> => responder.updateView({ viewId: opened.viewId, hash: opened.hash, view: next });
    let outcome: SlackBlock | string;
    try {
      outcome = await read();
    } catch (error) {
      await replace(homeNoticeModal(copy, view, context, copy.failed));
      throw error;
    }
    if (typeof outcome !== 'string' && !fitsMetadata(outcome)) outcome = copy.failed;
    if (typeof outcome === 'string') {
      // Said at the top of the Home whether the modal shows it or not: the refusal itself is the best answer either way.
      await replace(homeNoticeModal(copy, view, context, outcome));
      return outcome;
    }
    return (await replace(outcome)) === 'FAILED' ? copy.failed : undefined;
  }

  /**
   * Runs an action and, when it has something to say (not a modal that opened), publishes the agent's Home again with it, read now: no hash, so the outcome is
   * never lost to a publication made meanwhile. A fault (not a refusal) is said there too, then let through for the sink to log its class.
   */
  private async acted(slackUserId: string, actor: AgentActorRef, action: () => Promise<string | undefined>): Promise<void> {
    let notice: string | undefined;
    try {
      notice = await action();
    } catch (error) {
      await this.publish(slackUserId, actor, undefined, this.deps.copy.failed).catch(() => undefined);
      throw error;
    }
    if (notice !== undefined) await this.publish(slackUserId, actor, undefined, notice);
  }

  /**
   * ADR-0074 §5: who opened the Home lately only decides who gets a later republication, so a store that fails never keeps this one from being published: the
   * fault is logged by its class and code (never its message), and the next opening records it again.
   */
  private async bookkeeping(operation: 'opened' | 'forget', work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      const { name, code } = classifyError(error);
      this.deps.logger.warn('slack_home_viewers_failed', { operation, error: name, ...(code === undefined ? {} : { code }) });
    }
  }

  /** A refusal, logged with its code only (never its message), told with today's texts. */
  private refused(error: DomainError, said: string): string {
    this.deps.logger.warn('slack_action_refused', { code: error.code });
    return said;
  }

  /** The Home of that Slack user, read as `actor` now (`undefined`: the fixed view). With no hash, it replaces whatever Slack shows. */
  private async publish(slackUserId: string, actor: AgentActorRef | undefined, hash: string | undefined, notice?: string): Promise<void> {
    await this.deps.publish.execute({ tenantId: this.deps.tenantId, slackUserId, actor, hash, ...(notice === undefined ? {} : { notice }) });
  }
}
