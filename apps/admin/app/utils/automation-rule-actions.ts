import type { AutomationAction } from '@tasuke/sdk';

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

export const ACTION_TYPES = [
  'SET_PRIORITY',
  'SET_ASSIGNEE',
  'SET_TOPIC',
  'ADD_TICKET_TAG',
  'REMOVE_TICKET_TAG',
  'SET_STATUS',
  'SET_STATUS_CATEGORY',
  'ADD_INTERNAL_NOTE',
  'NOTIFY_AGENTS',
  'SEND_CUSTOMER_NOTICE',
] as const satisfies readonly AutomationAction['type'][];
