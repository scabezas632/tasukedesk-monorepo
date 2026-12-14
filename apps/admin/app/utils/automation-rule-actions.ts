import type { AutomationAction } from '@tasuke/sdk';
import type { Lookup } from './directory';

export function defaultAutomationAction(type: string): AutomationAction {
  switch (type) {
    case 'SET_ASSIGNEE':
      return { type: 'SET_ASSIGNEE', agentId: null };
    case 'SET_STATUS_CATEGORY':
      return { type: 'SET_STATUS_CATEGORY', category: 'OPEN' };
    case 'SET_STATUS':
      return { type: 'SET_STATUS', statusId: '' };
    case 'ADD_INTERNAL_NOTE':
      return { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: '' } };
    case 'SEND_CUSTOMER_NOTICE':
      return { type: 'SEND_CUSTOMER_NOTICE', template: '' };
    case 'NOTIFY_AGENTS':
      return { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: '' };
    case 'SET_TOPIC':
      return { type: 'SET_TOPIC', topicId: '' };
    case 'ADD_TICKET_TAG':
      return { type: 'ADD_TICKET_TAG', tagId: '' };
    case 'REMOVE_TICKET_TAG':
      return { type: 'REMOVE_TICKET_TAG', tagId: '' };
    default:
      return { type: 'SET_PRIORITY', priority: 'NORMAL' };
  }
}

/** The kinds of action by whom they reach, as they are offered. */
export const ACTION_GROUPS = [
  { id: 'ticket', types: ['SET_ASSIGNEE', 'SET_PRIORITY', 'SET_TOPIC', 'SET_STATUS', 'SET_STATUS_CATEGORY', 'ADD_TICKET_TAG', 'REMOVE_TICKET_TAG'] },
  { id: 'team', types: ['ADD_INTERNAL_NOTE', 'NOTIFY_AGENTS'] },
  { id: 'customer', types: ['SEND_CUSTOMER_NOTICE'] },
] as const satisfies readonly { id: string; types: readonly AutomationAction['type'][] }[];

/** A new action of a kind. A tag action starts on the first active tag (ADR-0091 §5), as a status condition starts on a status. */
export function startingAction(type: string, lookup: Lookup): AutomationAction {
  const action = defaultAutomationAction(type);
  const tag = lookup.activeTags()[0];
  return (action.type === 'ADD_TICKET_TAG' || action.type === 'REMOVE_TICKET_TAG') && tag !== undefined ? { ...action, tagId: tag.id } : action;
}
