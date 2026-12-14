import { automationNoticePlaceholdersFor } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { AUTOMATION_EVENT_GROUPS, ruleDraftIssues } from '../automation-rule-draft';
import { RULE_TEMPLATES, ruleStart, TRIGGER_GROUPS } from '../automation-rule-start';
import { unknownTemplateFields } from '../template-fields';

/** The key of each text, with what it was given. */
const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => [key, ...Object.values(params)].join(' ');
const start = (id: string) => ruleStart(id, t)!;

describe('the templates of a new rule', () => {
  it('are rules that start off, named as they are offered', () => {
    for (const template of RULE_TEMPLATES) {
      expect(start(template).draft).toMatchObject({ enabled: false, stopProcessing: false, name: `config.automations.start.template.${template}.title` });
    }
  });

  it('ask only for what they cannot know, and open where it is asked', () => {
    const missing = Object.fromEntries(RULE_TEMPLATES.map((template) => [template, [start(template).step, ...ruleDraftIssues(start(template).draft).map(({ issue, place }) => `${place}: ${issue}`)]]));
    expect(missing).toEqual({
      topicPriority: ['if', 'condition-all-0: condition'],
      topicAssignee: ['if', 'condition-all-0: condition', 'action-0: assignee'],
      slaNotice: ['when'],
      waitingReminder: ['when'],
      closeSolved: ['when'],
      acknowledgement: ['when'],
    });
  });

  it('do what they say', () => {
    const said = (id: string) => {
      const { trigger, conditions, actions } = start(id).draft;
      return [trigger.kind === 'EVENT' ? trigger.event : [trigger.amount, trigger.unit, trigger.statusScope], conditions.all.map(({ field }) => field), actions.map(({ type }) => type)];
    };
    expect(RULE_TEMPLATES.map(said)).toEqual([
      ['TICKET_CREATED', ['TOPIC'], ['SET_PRIORITY']],
      ['TICKET_CREATED', ['TOPIC'], ['SET_ASSIGNEE']],
      ['SLA_BREACHED', [], ['NOTIFY_AGENTS']],
      [[2, 'DAYS', 'WAITING_CUSTOMER'], [], ['ADD_INTERNAL_NOTE']],
      [[4, 'DAYS', 'SOLVED'], [], ['SET_STATUS_CATEGORY']],
      ['TICKET_CREATED', [], ['SEND_CUSTOMER_NOTICE']],
    ]);
    expect(start('closeSolved').draft.actions).toEqual([{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }]);
  });

  it('write a notice with data the API accepts in it', () => {
    const [notice] = start('acknowledgement').draft.actions;
    const template = notice?.type === 'SEND_CUSTOMER_NOTICE' ? notice.template : '';
    expect(template).toContain('{{ticket.number}}');
    expect(unknownTemplateFields(template, automationNoticePlaceholdersFor('TICKET_CREATED'))).toEqual([]);
  });
});

describe('a new rule from its trigger', () => {
  it('can start from every event and from a time in a status, which goes with the deadlines', () => {
    expect(TRIGGER_GROUPS.map(({ id, starts }) => [id, starts])).toEqual(AUTOMATION_EVENT_GROUPS.map(({ id, events }) => [id, id === 'deadlines' ? ['TIME', ...events] : events]));
  });

  it('holds nothing but the trigger, and goes on with what comes next: whom it applies to, or the time', () => {
    expect(start('CUSTOMER_REPLIED')).toEqual({ step: 'if', draft: { name: '', enabled: false, stopProcessing: false, trigger: { kind: 'EVENT', event: 'CUSTOMER_REPLIED' }, conditions: { all: [], any: [] }, actions: [] } });
    expect(start('TIME')).toMatchObject({ step: 'when', draft: { trigger: { kind: 'TIME' }, actions: [] } });
  });

  it('is nothing when the address names no such start', () => {
    expect(ruleStart('something', t)).toBeUndefined();
    expect(ruleStart('', t)).toBeUndefined();
  });
});
