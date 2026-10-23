import type { SlackBlock } from '../../application/ports/slack-threads.js';
import { escapeMrkdwn } from '../threads/mrkdwn-thread-composer.js';
import { actionValueOf, SlackAction, SlackHomeModal, SlackView } from './slack-actions.js';
import type { HomeViewContext, ViewContext } from './slack-actions.js';
import type { SlackInboundCopy } from './slack-inbound-copy.js';

/** An option of a select: an id and the name people read (a team, a status). */
export interface ModalOption {
  readonly id: string;
  readonly name: string;
}

/** The inputs of the modals (`block_id`), read back from a submission. */
export const ModalInput = { TEAM: 'team', REASON: 'reason', SUMMARY: 'summary', STATUS: 'status', REPLY_TEXT: 'reply_text', QUESTION: 'question', ESCALATION: 'escalation', NOTE: 'note', ANSWER: 'answer', TICKET: 'ticket' } as const;

/** The limits of the use cases (ADR-0055 §3, docs/04), told to Slack so it refuses longer text before submitting. */
const REASON_MAX = 1000;
const SUMMARY_MAX = 3000;
/**
 * A reply from Slack is a quick one: the whole text travels in the confirmation modal's metadata (3000 characters at most, JSON-escaped), so it is kept
 * well under; a longer reply is written in the panel.
 */
export const REPLY_MAX = 1200;
/** Slack's limit of a view's `private_metadata`, which the inbound schema enforces too: a longer one would come back as an unknown payload. */
export const MAX_PRIVATE_METADATA = 3000;
/** A contact's name travels in the reply modals' metadata: cut, it is only shown back in the scheduled-reply notice. */
const CONTACT_NAME_MAX = 100;
/** Slack's limits: 75 characters of a select's option, 100 options. */
const OPTION_TEXT_MAX = 75;
const OPTIONS_MAX = 100;
/** Slack's limit of radio buttons: past it, a select. */
const RADIOS_MAX = 10;

const plain = (text: string) => ({ type: 'plain_text', text });
const cut = (text: string, max: number): string => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text);

const select = (label: string, blockId: string, options: readonly ModalOption[], optional = false, initial?: ModalOption): SlackBlock => {
  const toOption = (option: ModalOption) => ({ text: plain(cut(option.name, OPTION_TEXT_MAX)), value: option.id });
  return {
    type: 'input',
    block_id: blockId,
    optional,
    label: plain(label),
    element: { type: 'static_select', action_id: blockId, options: options.slice(0, OPTIONS_MAX).map(toOption), ...(initial === undefined ? {} : { initial_option: toOption(initial) }) },
  };
};

const text = (label: string, blockId: string, maxLength: number, multiline: boolean, initial?: string): SlackBlock => ({
  type: 'input',
  block_id: blockId,
  label: plain(label),
  element: { type: 'plain_text_input', action_id: blockId, multiline, min_length: 1, max_length: maxLength, ...(initial === undefined ? {} : { initial_value: cut(initial, maxLength) }) },
});

/** One of a few choices, all in sight (radio buttons, at most ten), required. */
const radios = (label: string, blockId: string, options: readonly ModalOption[]): SlackBlock => ({
  type: 'input',
  block_id: blockId,
  label: plain(label),
  element: { type: 'radio_buttons', action_id: blockId, options: options.map((option) => ({ text: plain(cut(option.name, OPTION_TEXT_MAX)), value: option.id })) },
});

const modal = (callbackId: string, title: string, copy: SlackInboundCopy, context: Readonly<Record<string, unknown>>, blocks: readonly SlackBlock[]): SlackBlock => ({
  type: 'modal',
  callback_id: callbackId,
  title: plain(title),
  submit: plain(copy.modal.submit),
  close: plain(copy.modal.cancel),
  private_metadata: JSON.stringify(context),
  blocks,
});

/** "Derivar" (ADR-0055 §1): a specialist team of the product, the reason and the summary. */
export const escalateModal = (copy: SlackInboundCopy, context: ViewContext, teams: readonly ModalOption[]): SlackBlock =>
  modal(SlackView.ESCALATE, copy.modal.escalate, copy, context, [
    select(copy.modal.team, ModalInput.TEAM, teams),
    text(copy.modal.reason, ModalInput.REASON, REASON_MAX, false),
    text(copy.modal.summary, ModalInput.SUMMARY, SUMMARY_MAX, true),
  ]);

/** "Cambiar estado": only the statuses the ticket's workflow version reaches from where it is. */
export const changeStatusModal = (copy: SlackInboundCopy, context: ViewContext, statuses: readonly ModalOption[]): SlackBlock =>
  modal(SlackView.CHANGE_STATUS, copy.modal.changeStatus, copy, context, [select(copy.modal.status, ModalInput.STATUS, statuses)]);

/** The context of a reply modal with the contact's name cut. */
const replyContext = (context: ViewContext & { readonly contactName?: string }) => (context.contactName === undefined ? context : { ...context, contactName: cut(context.contactName, CONTACT_NAME_MAX) });

/**
 * "Responder al cliente" (ADR-0054 §6): the text, and an optional status change; the next step is the preview. ADR-0080 §9: no quick reply picker here, a link to
 * the ticket in the panel (`ticketUrl`, only its id) to use them there; without the panel's address, the same words without a link.
 */
export const replyComposeModal = (
  copy: SlackInboundCopy,
  context: ViewContext & { readonly contactName?: string },
  statuses: readonly ModalOption[],
  initialText?: string,
  ticketUrl?: string,
): SlackBlock =>
  modal(SlackView.REPLY_COMPOSE, copy.modal.reply, copy, replyContext(context), [
    text(copy.modal.replyText, ModalInput.REPLY_TEXT, REPLY_MAX, true, initialText),
    { type: 'context', elements: [{ type: 'plain_text', text: copy.modal.replyHint }] },
    { type: 'context', elements: [ticketUrl === undefined ? { type: 'plain_text', text: copy.modal.quickRepliesNoPanel } : { type: 'mrkdwn', text: copy.modal.quickRepliesInPanel(ticketUrl) }] },
    ...(statuses.length === 0 ? [] : [select(copy.modal.statusOptional, ModalInput.STATUS, statuses, true)]),
  ]);

/** The preview of the reply (docs/06): exactly the text that will be sent, and the status it moves to; submitting it sends. */
export const replyConfirmModal = (
  copy: SlackInboundCopy,
  context: ViewContext & { readonly contactName?: string },
  reply: { readonly text: string; readonly status: ModalOption | undefined },
): SlackBlock =>
  modal(SlackView.REPLY_CONFIRM, copy.modal.confirmReply, copy, { ...replyContext(context), replyText: reply.text, ...(reply.status === undefined ? {} : { statusId: reply.status.id }) }, [
    { type: 'section', text: { type: 'mrkdwn', text: copy.modal.preview } },
    { type: 'section', text: { type: 'plain_text', text: reply.text, emoji: false } },
    ...(reply.status === undefined ? [] : [{ type: 'context', elements: [{ type: 'mrkdwn', text: copy.modal.previewStatus(escapeMrkdwn(reply.status.name)) }] }]),
  ]);

/** Whether Slack will carry the view's metadata back on submission (`MAX_PRIVATE_METADATA`): a reply escaped past it is asked to be shortened. */
export const fitsMetadata = (view: SlackBlock): boolean => typeof view['private_metadata'] !== 'string' || view['private_metadata'].length <= MAX_PRIVATE_METADATA;

/** "Solicitar información" (ADR-0055 §4): the question for the help desk. */
export const requestInformationModal = (copy: SlackInboundCopy, context: ViewContext): SlackBlock =>
  modal(SlackView.REQUEST_INFORMATION, copy.modal.requestInformation, copy, context, [text(copy.modal.question, ModalInput.QUESTION, SUMMARY_MAX, true)]);

/** "Devolver" (ADR-0055 §2): the reason. */
export const returnEscalationModal = (copy: SlackInboundCopy, context: ViewContext): SlackBlock =>
  modal(SlackView.RETURN_ESCALATION, copy.modal.returnEscalation, copy, context, [text(copy.modal.reason, ModalInput.REASON, REASON_MAX, true)]);

/** "Redirigir" (ADR-0055 §3): another specialist team of the product, and the reason. */
export const redirectEscalationModal = (copy: SlackInboundCopy, context: ViewContext, teams: readonly ModalOption[]): SlackBlock =>
  modal(SlackView.REDIRECT_ESCALATION, copy.modal.redirectEscalation, copy, context, [select(copy.modal.team, ModalInput.TEAM, teams), text(copy.modal.reason, ModalInput.REASON, REASON_MAX, true)]);

/** ADR-0056 §4: "Nota a la derivación" from the ticket's thread: one of the open escalations of the ticket (the one of the step chosen), and the note. */
export const helpDeskNoteModal = (copy: SlackInboundCopy, context: ViewContext, escalations: readonly ModalOption[], initial: ModalOption): SlackBlock =>
  modal(SlackView.ADD_ESCALATION_NOTE, copy.modal.escalationNote, copy, context, [select(copy.modal.escalation, ModalInput.ESCALATION, escalations, false, initial), text(copy.modal.note, ModalInput.NOTE, SUMMARY_MAX, true)]);

/** ADR-0056 §4: "Responder a la derivación" from the ticket's thread: one of the escalations waiting for the help desk, and the answer. */
export const provideInformationModal = (copy: SlackInboundCopy, context: ViewContext, escalations: readonly ModalOption[], initial: ModalOption): SlackBlock =>
  modal(SlackView.PROVIDE_ESCALATION_INFORMATION, copy.modal.provideInformation, copy, context, [
    select(copy.modal.escalation, ModalInput.ESCALATION, escalations, false, initial),
    text(copy.modal.answer, ModalInput.ANSWER, SUMMARY_MAX, true),
  ]);

/**
 * ADR-0074 §3, ADR-0066 §7: «Vincular a una derivación» from the Home: one of the open escalations the help desk sees in «Mis derivaciones», named by facts
 * only. ADR-0053: it says first that linking may move the ticket and send the customer the configured notice, which the system sends by its own port.
 */
export const linkTicketModal = (copy: SlackInboundCopy, context: HomeViewContext, escalations: readonly ModalOption[]): SlackBlock =>
  modal(SlackHomeModal.LINK_TICKET, copy.modal.linkTicket, copy, context, [
    { type: 'context', elements: [{ type: 'mrkdwn', text: copy.modal.linkWarning }] },
    select(copy.modal.escalation, ModalInput.ESCALATION, escalations),
  ]);

/** ADR-0074 §3, ADR-0066 §5: «Desvincular» from the Home: which of the escalation's linked tickets, by number and working subject only. */
export const unlinkTicketModal = (copy: SlackInboundCopy, context: HomeViewContext, tickets: readonly ModalOption[]): SlackBlock =>
  modal(SlackHomeModal.UNLINK_TICKET, copy.modal.unlinkTicket, copy, context, [
    tickets.length <= RADIOS_MAX ? radios(copy.modal.ticket, ModalInput.TICKET, tickets) : select(copy.modal.ticket, ModalInput.TICKET, tickets),
  ]);

/** The titles of the Home's modals, the same while loading, chosen and once something is said. */
const homeModalTitle = (copy: SlackInboundCopy, view: SlackHomeModal): string => (view === SlackHomeModal.LINK_TICKET ? copy.modal.linkTicket : copy.modal.unlinkTicket);

/**
 * Review finding R3-trigger-window: a Home modal that only says something, with nothing to submit: «Cargando…» while its options are read (opened at once
 * with the trigger id, which Slack takes for 3 seconds), or what to say instead of them. Same callback id and metadata as the modal it stands for, so a
 * submission that somehow arrives is parsed as that modal's (and refused by its use case for lack of a choice).
 */
export const homeNoticeModal = (copy: SlackInboundCopy, view: SlackHomeModal, context: HomeViewContext, notice: string): SlackBlock => ({
  type: 'modal',
  callback_id: view,
  title: plain(homeModalTitle(copy, view)),
  close: plain(copy.modal.close),
  private_metadata: JSON.stringify(context),
  blocks: [{ type: 'section', text: { type: 'mrkdwn', text: notice } }],
});

/** The Home modal while its options are read. */
export const homeLoadingModal = (copy: SlackInboundCopy, view: SlackHomeModal, context: HomeViewContext): SlackBlock => homeNoticeModal(copy, view, context, copy.modal.loading);

/** The ephemeral message of a scheduled reply (ADR-0008, docs/05): when it leaves, with "Deshacer" and "Enviar ahora" bound to that reply. */
export const scheduledReplyBlocks = (copy: SlackInboundCopy, notice: string, ids: { readonly ticketId: string; readonly messageId: string }): readonly SlackBlock[] => {
  const value = actionValueOf(ids);
  return [
    { type: 'section', text: { type: 'mrkdwn', text: notice } },
    {
      type: 'actions',
      block_id: 'tasuke_reply_actions',
      elements: [
        { type: 'button', action_id: SlackAction.UNDO_REPLY, text: plain(copy.buttons.undo), value, style: 'danger' },
        { type: 'button', action_id: SlackAction.SEND_REPLY_NOW, text: plain(copy.buttons.sendNow), value },
      ],
    },
  ];
};
