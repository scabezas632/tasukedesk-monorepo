import { z } from 'zod';

/**
 * The ids of the buttons and modals Tasuke posts in Slack (SP-19, ADR-0054 §6, ADR-0055 §7): what an interaction names, and nothing else. A button's value
 * carries ids only, and an id never authorizes anything: the use case it leads to decides with the actor Slack's user maps to (golden rules 3 and 9).
 */
export const SlackAction = {
  TAKE_TICKET: 'tasuke_take_ticket',
  ESCALATE: 'tasuke_escalate',
  CHANGE_STATUS: 'tasuke_change_status',
  REPLY: 'tasuke_reply',
  TAKE_ESCALATION: 'tasuke_take_escalation',
  REQUEST_INFORMATION: 'tasuke_request_information',
  RETURN_ESCALATION: 'tasuke_return_escalation',
  REDIRECT_ESCALATION: 'tasuke_redirect_escalation',
  UNDO_REPLY: 'tasuke_undo_reply',
  SEND_REPLY_NOW: 'tasuke_send_reply_now',
  ADD_ESCALATION_NOTE: 'tasuke_add_escalation_note',
  PROVIDE_ESCALATION_INFORMATION: 'tasuke_provide_escalation_information',
} as const;
export type SlackAction = (typeof SlackAction)[keyof typeof SlackAction];

export const isSlackAction = (value: string): value is SlackAction => (Object.values(SlackAction) as string[]).includes(value);

/**
 * The buttons of the Home tab (ADR-0074 §2-3), a vocabulary of their own: they are pressed in the agent's private view, not in a channel, so they never name
 * a thread and their value needs no ticket.
 */
export const SlackHomeAction = {
  REFRESH: 'tasuke_home_refresh',
  /** ADR-0074 §3: «Tomar derivación» on a PENDING row of «Derivaciones de mi equipo». */
  TAKE_ESCALATION: 'tasuke_home_take_escalation',
  /** ADR-0074 §3, ADR-0066 §7: «Vincular a una derivación» on a row of «Mis tickets»: opens the modal of open escalations. */
  LINK_TICKET: 'tasuke_home_link_ticket',
  /** ADR-0074 §3, ADR-0066 §5: «Desvincular» on a row of «Mis derivaciones» with other linked tickets: opens the modal of its tickets. */
  UNLINK_TICKET: 'tasuke_home_unlink_ticket',
} as const;
export type SlackHomeAction = (typeof SlackHomeAction)[keyof typeof SlackHomeAction];

export const isSlackHomeAction = (value: string): value is SlackHomeAction => (Object.values(SlackHomeAction) as string[]).includes(value);

/** The modals (`callback_id`), each submitted to one use case. */
export const SlackView = {
  ESCALATE: 'tasuke_escalate_view',
  CHANGE_STATUS: 'tasuke_change_status_view',
  REPLY_COMPOSE: 'tasuke_reply_compose_view',
  REPLY_CONFIRM: 'tasuke_reply_confirm_view',
  REQUEST_INFORMATION: 'tasuke_request_information_view',
  RETURN_ESCALATION: 'tasuke_return_escalation_view',
  REDIRECT_ESCALATION: 'tasuke_redirect_escalation_view',
  ADD_ESCALATION_NOTE: 'tasuke_add_escalation_note_view',
  PROVIDE_ESCALATION_INFORMATION: 'tasuke_provide_escalation_information_view',
} as const;
export type SlackView = (typeof SlackView)[keyof typeof SlackView];

export const isSlackView = (value: string): value is SlackView => (Object.values(SlackView) as string[]).includes(value);

const slackId = z.string().min(1).max(64);

/**
 * What a button names: the ticket, and the team of the channel for the escalation buttons, the reply for its undo and "send now", or the escalation of a step
 * for the help desk's buttons in the ticket's thread (ADR-0056 §4).
 */
export const actionValueSchema = z.object({ ticketId: slackId, teamId: slackId.optional(), messageId: slackId.optional(), escalationId: slackId.optional() });
export type ActionValue = z.infer<typeof actionValueSchema>;

export const actionValueOf = (value: ActionValue): string => JSON.stringify(value);

/** What a Home button names: ids only, none required (Refresh names nothing). An id never authorizes anything: the use case decides with the mapped actor. */
export const homeActionValueSchema = z.object({ ticketId: slackId.optional(), escalationId: slackId.optional() });
export type HomeActionValue = z.infer<typeof homeActionValueSchema>;

export const homeActionValueOf = (value: HomeActionValue): string => JSON.stringify(value);

/** What «Take escalation» and «Unlink» name: the escalation, and nothing else. */
const homeEscalationValueSchema = z.object({ escalationId: slackId });
/** What «Link to an escalation» names: the ticket, and nothing else. */
const homeTicketValueSchema = z.object({ ticketId: slackId });

/** Each Home button's value, read with its own schema: one that does not name what its action needs is not one of Tasuke's. */
export const homeActionValueSchemaOf = (action: SlackHomeAction): z.ZodType<HomeActionValue> => {
  switch (action) {
    case SlackHomeAction.REFRESH:
      return homeActionValueSchema;
    case SlackHomeAction.TAKE_ESCALATION:
    case SlackHomeAction.UNLINK_TICKET:
      return homeEscalationValueSchema;
    case SlackHomeAction.LINK_TICKET:
      return homeTicketValueSchema;
  }
};

/** The modals opened from the Home tab (`callback_id`), a vocabulary of their own: their metadata names no channel, only the ids they act on. */
export const SlackHomeModal = {
  LINK_TICKET: 'tasuke_home_link_ticket_view',
  UNLINK_TICKET: 'tasuke_home_unlink_ticket_view',
} as const;
export type SlackHomeModal = (typeof SlackHomeModal)[keyof typeof SlackHomeModal];

export const isSlackHomeModal = (value: string): value is SlackHomeModal => (Object.values(SlackHomeModal) as string[]).includes(value);

/** What a Home modal keeps between its opening and its submission: that it is the Home's, and the ids it acts on. Never a text a person wrote. */
export const homeViewContextSchema = z.object({ home: z.literal(true), ticketId: slackId.optional(), escalationId: slackId.optional() });
export type HomeViewContext = z.infer<typeof homeViewContextSchema>;

/**
 * What a modal keeps between its opening and its submission (`private_metadata`, at most 3000 characters): where it was opened (the channel and the thread, to
 * answer there) and the ids it acts on. Never a text a person wrote.
 */
export const viewContextSchema = z.object({
  ticketId: slackId,
  channelId: slackId,
  threadTs: slackId.optional(),
  escalationId: slackId.optional(),
});
export type ViewContext = z.infer<typeof viewContextSchema>;
