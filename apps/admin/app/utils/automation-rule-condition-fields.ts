import type { AutomationCondition } from '@tasuke/sdk';
import type { Lookup } from './directory';

export const CONDITION_FIELDS = [
  'CHANNEL',
  'ORIGIN',
  'TOPIC',
  'PRIORITY',
  'ASSIGNEE',
  'OWNER_TEAM',
  'COMPANY',
  'SLA',
  'STATUS_CATEGORY',
  'STATUS',
] as const satisfies readonly AutomationCondition['field'][];

export type ConditionField = (typeof CONDITION_FIELDS)[number];

export function emptyCondition(field: ConditionField = 'PRIORITY'): AutomationCondition {
  switch (field) {
    case 'CHANNEL':
      return { field, operator: 'IS', value: 'WEB' };
    case 'ORIGIN':
      return { field, operator: 'IS', value: 'NEW' };
    case 'TOPIC':
      return { field, operator: 'IS', value: null };
    case 'PRIORITY':
      return { field, operator: 'IS', value: 'NORMAL' };
    case 'ASSIGNEE':
      return { field, operator: 'IS', value: null };
    case 'OWNER_TEAM':
      return { field, operator: 'IS', value: '' };
    case 'COMPANY':
      return { field, operator: 'IS', value: null };
    case 'SLA':
      return { field, operator: 'IS', clock: 'FIRST_RESPONSE', value: 'ON_TIME' };
    case 'STATUS_CATEGORY':
      return { field, operator: 'IS', value: 'OPEN' };
    case 'STATUS':
      return { field, operator: 'IS', value: '' };
  }
}

export function conditionFieldOptions(t: (key: string) => string): { value: ConditionField; label: string }[] {
  return CONDITION_FIELDS.map((field) => ({ value: field, label: t(`config.automations.conditions.field.${field}`) }));
}

export function statusesInCategory(lookup: Lookup, category: string): { value: string; label: string }[] {
  return lookup
    .statuses()
    .filter((status) => status.category === category && !status.archived)
    .map((status) => ({ value: status.id, label: status.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
