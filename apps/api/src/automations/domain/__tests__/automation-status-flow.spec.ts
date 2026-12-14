import { describe, expect, it } from 'vitest';
import type { AutomationConditions, AutomationStatusAction, AutomationTrigger } from '../automation-rule.js';
import { statusActionObstacle, statusesLosingAction } from '../automation-status-flow.js';
import type { AutomationFlow } from '../automation-status-flow.js';

const NEW = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const IN_ANALYSIS = '00000000-0000-7000-8000-0000000000c3';
const REVIEW = '00000000-0000-7000-8000-0000000000c4';
const SOLVED = '00000000-0000-7000-8000-0000000000c5';
const CLOSED = '00000000-0000-7000-8000-0000000000c6';

type Edge = readonly [from: string, to: string, asksWhoMoves?: 'asks'];
const flow = (...edges: Edge[]): AutomationFlow => ({
  statuses: [
    { statusId: NEW, category: 'NEW' },
    { statusId: IN_PROGRESS, category: 'OPEN' },
    { statusId: IN_ANALYSIS, category: 'OPEN' },
    { statusId: REVIEW, category: 'ON_HOLD' },
    { statusId: SOLVED, category: 'SOLVED' },
    { statusId: CLOSED, category: 'CLOSED' },
  ],
  startStatusId: NEW,
  transitions: edges.map(([fromStatusId, toStatusId, asks]) => ({ fromStatusId, toStatusId, asksWhoMoves: asks !== undefined })),
});

const REPLIED: AutomationTrigger = { type: 'EVENT', event: 'CUSTOMER_REPLIED' };
const CREATED: AutomationTrigger = { type: 'EVENT', event: 'TICKET_CREATED' };
const toOpen: AutomationStatusAction = { type: 'SET_STATUS_CATEGORY', category: 'OPEN' };
const to = (statusId: string): AutomationStatusAction => ({ type: 'SET_STATUS', statusId });
const all = (...conditions: AutomationConditions['all']): AutomationConditions => ({ all: conditions, any: [] });
const NONE = all();
const inReview = all({ field: 'STATUS', operator: 'IS', value: REVIEW });

describe('where a status action of a rule works (ADR-0144 §3)', () => {
  describe('the obstacle of an action that works from no origin status (§4)', () => {
    it.each<[string, AutomationFlow, AutomationStatusAction, ReturnType<typeof statusActionObstacle>]>([
      ['an exact status with an edge that asks nothing', flow([REVIEW, IN_PROGRESS]), to(IN_PROGRESS), undefined],
      ['an exact status without an edge', flow([REVIEW, SOLVED]), to(IN_PROGRESS), 'NO_TRANSITION'],
      ['an exact status whose edge asks who moves', flow([REVIEW, IN_PROGRESS, 'asks']), to(IN_PROGRESS), 'TRANSITION_HAS_CONDITIONS'],
      ['an exact status, whatever other status of its category is reachable', flow([REVIEW, IN_PROGRESS], [REVIEW, IN_ANALYSIS]), to(IN_PROGRESS), undefined],
      ['a status that is not of the product', flow([REVIEW, IN_PROGRESS]), to('00000000-0000-7000-8000-0000000000ff'), 'NO_TRANSITION'],
      ['a category with one edge to it', flow([REVIEW, IN_PROGRESS], [REVIEW, SOLVED]), toOpen, undefined],
      ['a category without an edge to it', flow([REVIEW, SOLVED]), toOpen, 'NO_TRANSITION'],
      ['a category with several edges to it', flow([REVIEW, IN_PROGRESS], [REVIEW, IN_ANALYSIS]), toOpen, 'SEVERAL_TRANSITIONS'],
      ['a category with several edges to it, whatever one of them asks', flow([REVIEW, IN_PROGRESS], [REVIEW, IN_ANALYSIS, 'asks']), toOpen, 'SEVERAL_TRANSITIONS'],
      ['a category whose one edge asks who moves', flow([REVIEW, IN_PROGRESS, 'asks']), toOpen, 'TRANSITION_HAS_CONDITIONS'],
    ])('from one status: %s', (_, version, action, obstacle) => {
      expect(statusActionObstacle(version, { trigger: REPLIED, conditions: inReview, action })).toBe(obstacle);
    });

    it('is none when the action works from some origin status and not from others: normal in a rule that names no status', () => {
      expect(statusActionObstacle(flow([REVIEW, IN_PROGRESS]), { trigger: REPLIED, conditions: NONE, action: to(IN_PROGRESS) })).toBeUndefined();
    });

    it('is the one to act on when the origin statuses fail for different reasons: several edges, then one that asks who moves, then no edge', () => {
      const rule = { trigger: REPLIED, conditions: NONE, action: toOpen } as const;
      expect(statusActionObstacle(flow([NEW, SOLVED], [SOLVED, IN_PROGRESS, 'asks'], [REVIEW, IN_PROGRESS], [REVIEW, IN_ANALYSIS]), rule)).toBe('SEVERAL_TRANSITIONS');
      expect(statusActionObstacle(flow([NEW, SOLVED], [SOLVED, IN_PROGRESS, 'asks']), rule)).toBe('TRANSITION_HAS_CONDITIONS');
      expect(statusActionObstacle(flow([NEW, SOLVED]), rule)).toBe('NO_TRANSITION');
    });

    it('never counts an edge out of a closed status: a closed ticket does not move', () => {
      expect(statusActionObstacle(flow([CLOSED, IN_PROGRESS]), { trigger: REPLIED, conditions: NONE, action: to(IN_PROGRESS) })).toBe('NO_TRANSITION');
    });

    it.each<[string, AutomationConditions, AutomationStatusAction]>([
      ['every origin status already is the target', all({ field: 'STATUS', operator: 'IS', value: IN_PROGRESS }), to(IN_PROGRESS)],
      ['every origin status already is of the target category', all({ field: 'STATUS_CATEGORY', operator: 'IS', value: 'OPEN' }), toOpen],
      ['its conditions contradict each other', all({ field: 'STATUS', operator: 'IS', value: NEW }, { field: 'STATUS_CATEGORY', operator: 'IS', value: 'OPEN' }), to(SOLVED)],
    ])('is none, for there is nothing to warn about, when %s', (_, conditions, action) => {
      expect(statusActionObstacle(flow([NEW, SOLVED]), { trigger: REPLIED, conditions, action })).toBeUndefined();
    });
  });

  describe('the origin statuses', () => {
    // From NEW the action works; from REVIEW it does not. So the answer says which of the two the rule starts from.
    const version = flow([NEW, IN_PROGRESS]);
    const works = (trigger: AutomationTrigger, conditions: AutomationConditions = NONE): boolean => statusActionObstacle(version, { trigger, conditions, action: to(IN_PROGRESS) }) === undefined;

    it.each(['TICKET_CREATED', 'TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT'] as const)('are the initial status of the product for a rule on %s', (event) => {
      expect(works({ type: 'EVENT', event })).toBe(true);
      const onlyFromReview = flow([REVIEW, IN_PROGRESS]);
      expect(statusActionObstacle(onlyFromReview, { trigger: { type: 'EVENT', event }, conditions: NONE, action: to(IN_PROGRESS) })).toBe('NO_TRANSITION');
    });

    it('are every status when nothing limits them', () => {
      expect(statusActionObstacle(flow([REVIEW, IN_PROGRESS]), { trigger: REPLIED, conditions: NONE, action: to(IN_PROGRESS) })).toBeUndefined();
      expect(works({ type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: null })).toBe(true);
    });

    it.each<[string, AutomationConditions, boolean]>([
      ['the status is', all({ field: 'STATUS', operator: 'IS', value: NEW }), true],
      ['the status is another', inReview, false],
      ['the status is not', all({ field: 'STATUS', operator: 'IS_NOT', value: NEW }), false],
      ['the category is', all({ field: 'STATUS_CATEGORY', operator: 'IS', value: 'NEW' }), true],
      ['the category is another', all({ field: 'STATUS_CATEGORY', operator: 'IS', value: 'ON_HOLD' }), false],
      ['the category is not', all({ field: 'STATUS_CATEGORY', operator: 'IS_NOT', value: 'NEW' }), false],
      ['a condition on anything else', all({ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }), true],
      ['a status in «any»', { all: [], any: [{ field: 'STATUS', operator: 'IS', value: REVIEW }] }, true],
    ])('are the ones the «all» conditions admit, the «any» ones aside: %s', (_, conditions, expected) => {
      expect(works(REPLIED, conditions)).toBe(expected);
    });

    it.each<[string, Extract<AutomationTrigger, { type: 'TIME' }>['status'], boolean]>([
      ['a category', { category: 'NEW', statusId: null }, true],
      ['another category', { category: 'ON_HOLD', statusId: null }, false],
      ['one status', { category: 'ON_HOLD', statusId: REVIEW }, false],
    ])('are the ones a rule by time looks at: %s', (_, status, expected) => {
      expect(works({ type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status })).toBe(expected);
    });
  });

  describe('the statuses a rule stops working from with another version (§5)', () => {
    it('names the initial status when an added edge leaves a category with two to choose from, as in the example of the ADR', () => {
      const current = flow([NEW, IN_PROGRESS], [REVIEW, IN_PROGRESS]);
      const draft = flow([NEW, IN_PROGRESS], [NEW, IN_ANALYSIS], [REVIEW, IN_PROGRESS]);
      expect(statusesLosingAction(current, draft, { trigger: CREATED, conditions: NONE, action: toOpen })).toEqual([NEW]);
      expect(statusesLosingAction(current, draft, { trigger: CREATED, conditions: NONE, action: to(IN_PROGRESS) })).toEqual([]);
    });

    it('names each origin status it stops working from, in the order of the statuses, even if it still works from others', () => {
      const current = flow([SOLVED, IN_PROGRESS], [NEW, IN_PROGRESS], [REVIEW, IN_PROGRESS]);
      const draft = flow([REVIEW, IN_PROGRESS], [SOLVED, IN_PROGRESS, 'asks']);
      expect(statusesLosingAction(current, draft, { trigger: REPLIED, conditions: NONE, action: to(IN_PROGRESS) })).toEqual([NEW, SOLVED]);
    });

    it('names none from which the rule does not work today, nor one it starts to work from', () => {
      const current = flow([NEW, IN_PROGRESS]);
      const draft = flow([NEW, IN_PROGRESS], [REVIEW, IN_PROGRESS]);
      expect(statusesLosingAction(current, draft, { trigger: REPLIED, conditions: NONE, action: to(IN_PROGRESS) })).toEqual([]);
      expect(statusesLosingAction(current, flow([NEW, IN_PROGRESS]), { trigger: REPLIED, conditions: inReview, action: to(IN_PROGRESS) })).toEqual([]);
    });

    it('names none the rule never starts from', () => {
      const current = flow([NEW, IN_PROGRESS], [REVIEW, IN_PROGRESS]);
      expect(statusesLosingAction(current, flow([REVIEW, IN_PROGRESS]), { trigger: REPLIED, conditions: inReview, action: to(IN_PROGRESS) })).toEqual([]);
    });
  });
});
