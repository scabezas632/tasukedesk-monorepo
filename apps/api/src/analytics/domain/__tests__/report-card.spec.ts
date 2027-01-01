import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TICKET_PRIORITIES, TICKET_SOURCES } from '../../../ticketing/domain/ticket-vocabulary.js';
import { cardOf, definitionOf, isAboutAssignees, MAX_REPORT_CARD_ROWS, MAX_REPORT_CARD_TITLE, MAX_REPORT_FILTER_VALUES, MAX_REPORT_GRID_ROWS, MIN_REPORT_CARD_SIZE, REPORT_GRID_COLUMNS, REPORT_MEASURES, REPORT_PRIORITIES, REPORT_SOURCES, reportMeasureOf } from '../report-card.js';
import type { ReportCardInput, ReportDimension, ReportGrouping, ReportValue } from '../report-card.js';
import { InvalidReportCardError } from '../report-dashboard.errors.js';

const CARD_ID = '00000000-0000-7000-8000-0000000000c1';
const TOPIC = '00000000-0000-7000-8000-0000000000a1';
const FIELD = '00000000-0000-7000-8000-0000000000f1';
const OTHER_FIELD = '00000000-0000-7000-8000-0000000000f2';

const card = (over: Partial<ReportCardInput> = {}): ReportCardInput => ({
  title: 'Creados por tema',
  measure: 'TICKETS_CREATED',
  hours: null,
  groupings: [{ by: 'TOPIC' }],
  filters: [],
  shape: 'BARS',
  place: { x: 0, y: 0, w: 12, h: 8 },
  ...over,
});

const refused = (over: Partial<ReportCardInput>): { field: string; reason: string } => {
  const { field, reason } = expectErr(cardOf(CARD_ID, card(over)), InvalidReportCardError);
  return { field, reason };
};

describe('a card of a report dashboard (ADR-0192 §1 to §3)', () => {
  it('keeps what it measures, how it groups and filters it and how it looks, with a trimmed title', () => {
    const made = expectOk(cardOf(CARD_ID, card({ title: '  Creados por tema  ', filters: [{ by: 'PRIORITY', values: ['HIGH', 'URGENT'] }] })));

    expect(made).toEqual({ ...card(), id: CARD_ID, filters: [{ by: 'PRIORITY', values: ['HIGH', 'URGENT'] }] });
  });

  it.each([
    ['', 'REQUIRED'],
    ['   ', 'REQUIRED'],
    ['x'.repeat(MAX_REPORT_CARD_TITLE + 1), 'TOO_LONG'],
  ])('refuses the title «%s»', (title, reason) => {
    expect(refused({ title })).toEqual({ field: 'title', reason });
  });

  it.each([
    ['the smallest card, in the last column', { x: REPORT_GRID_COLUMNS - MIN_REPORT_CARD_SIZE.w, y: 0, ...MIN_REPORT_CARD_SIZE }],
    ['a whole row, as tall as one may be', { x: 0, y: 0, w: REPORT_GRID_COLUMNS, h: MAX_REPORT_CARD_ROWS }],
    ['the last rows of the grid', { x: 0, y: MAX_REPORT_GRID_ROWS - 8, w: 12, h: 8 }],
  ])('may take %s', (_, place) => {
    expect(expectOk(cardOf(CARD_ID, card({ place }))).place).toEqual(place);
  });

  it.each([
    ['before the first column', { x: -1 }],
    ['past the last column', { x: 13 }],
    ['above the first row', { y: -1 }],
    ['past the last row', { y: MAX_REPORT_GRID_ROWS - 7 }],
    ['between two columns', { x: 0.5 }],
    ['between two rows', { y: 0.5 }],
    ['too narrow', { w: MIN_REPORT_CARD_SIZE.w - 1 }],
    ['too low', { h: MIN_REPORT_CARD_SIZE.h - 1 }],
    ['too tall', { h: MAX_REPORT_CARD_ROWS + 1 }],
    ['no number', { w: Number.NaN }],
  ])('refuses a place %s', (_, over) => {
    expect(refused({ place: { x: 0, y: 0, w: 12, h: 8, ...over } })).toEqual({ field: 'place', reason: 'INVALID' });
  });

  it('is tried without a place: what it shows does not depend on where it is', () => {
    const { place, ...definition } = card();
    expect(place).toBeDefined();
    expect(expectOk(definitionOf(definition))).toEqual(definition);
  });

  const ticketDimensions: ReportGrouping[] = [
    { by: 'TIME', step: 'WEEK' },
    { by: 'STATUS' },
    { by: 'STATUS_CATEGORY' },
    { by: 'PRIORITY' },
    { by: 'TOPIC' },
    { by: 'ASSIGNEE' },
    { by: 'COMPANY' },
    { by: 'SOURCE' },
    { by: 'TAG' },
    { by: 'PRODUCT_GROUP' },
    { by: 'ALIAS' },
    { by: 'CUSTOM_FIELD', fieldId: FIELD },
  ];

  it.each([
    ['TICKETS', ticketDimensions, [{ by: 'TEAM' }, { by: 'PRODUCT' }]],
    ['ESCALATIONS', [{ by: 'TIME', step: 'DAY' }, { by: 'TEAM' }], [{ by: 'TOPIC' }, { by: 'ASSIGNEE' }, { by: 'PRODUCT' }]],
    ['REQUESTS', [{ by: 'TIME', step: 'MONTH' }, { by: 'PRODUCT' }], [{ by: 'TOPIC' }, { by: 'TEAM' }, { by: 'PRODUCT_GROUP' }, { by: 'ALIAS' }]],
  ] as const)('groups the measures of %s only by what they have', (subject, allowed, others) => {
    const measures = REPORT_MEASURES.filter((measure) => reportMeasureOf(measure).subject === subject);
    expect(measures.length).toBeGreaterThan(0);

    for (const measure of measures) {
      const hours = reportMeasureOf(measure).kind === 'DURATION' ? 'ELAPSED' : null;
      for (const grouping of allowed) expectOk(cardOf(CARD_ID, card({ measure, hours, groupings: [grouping] })));
      for (const grouping of others) expect(refused({ measure, hours, groupings: [grouping as ReportGrouping] })).toEqual({ field: 'groupings', reason: 'NOT_FOR_MEASURE' });
    }
  });

  it('takes up to two groupings that are not the same', () => {
    expectOk(cardOf(CARD_ID, card({ groupings: [{ by: 'TOPIC' }, { by: 'PRIORITY' }] })));
    expectOk(cardOf(CARD_ID, card({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: FIELD }, { by: 'CUSTOM_FIELD', fieldId: OTHER_FIELD }] })));

    expect(refused({ groupings: [{ by: 'TOPIC' }, { by: 'PRIORITY' }, { by: 'SOURCE' }] })).toEqual({ field: 'groupings', reason: 'TOO_MANY' });
    expect(refused({ groupings: [{ by: 'TOPIC' }, { by: 'TOPIC' }] })).toEqual({ field: 'groupings', reason: 'REPEATED' });
    expect(refused({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: FIELD }, { by: 'CUSTOM_FIELD', fieldId: FIELD.toUpperCase() }] })).toEqual({ field: 'groupings', reason: 'REPEATED' });
    expect(refused({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: 'project' }] })).toEqual({ field: 'groupings', reason: 'INVALID' });
  });

  it('puts the time first: a series in time is read along it', () => {
    expectOk(cardOf(CARD_ID, card({ groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }] })));

    expect(refused({ groupings: [{ by: 'PRIORITY' }, { by: 'TIME', step: 'WEEK' }] })).toEqual({ field: 'groupings', reason: 'TIME_NOT_FIRST' });
  });

  it.each([
    ['FIGURE', [], true],
    ['FIGURE', [{ by: 'TOPIC' }], false],
    ['BARS', [{ by: 'TOPIC' }], true],
    ['BARS', [], false],
    ['LINE', [{ by: 'TIME', step: 'DAY' }], true],
    ['LINE', [{ by: 'TOPIC' }], false],
    ['LINE', [], false],
    ['TABLE', [], true],
    ['TABLE', [{ by: 'TOPIC' }, { by: 'PRIORITY' }], true],
  ] as const)('shows as %s what is grouped by %j: %s', (shape, groupings, fits) => {
    if (fits) expectOk(cardOf(CARD_ID, card({ shape, groupings })));
    else expect(refused({ shape, groupings })).toEqual({ field: 'shape', reason: 'NOT_FOR_GROUPINGS' });
  });

  it('asks a time for its hours, and nothing else for them', () => {
    expectOk(cardOf(CARD_ID, card({ measure: 'RESOLUTION_TIME', hours: 'BUSINESS' })));

    expect(refused({ measure: 'RESOLUTION_TIME', hours: null })).toEqual({ field: 'hours', reason: 'REQUIRED' });
    expect(refused({ measure: 'TICKETS_CREATED', hours: 'ELAPSED' })).toEqual({ field: 'hours', reason: 'NOT_FOR_MEASURE' });
  });

  describe('its filters', () => {
    it.each<[ReportDimension, ReportValue[], string]>([
      ['TIME', ['WEEK'], 'NOT_FOR_MEASURE'],
      ['TEAM', [TOPIC], 'NOT_FOR_MEASURE'],
      ['TOPIC', [], 'REQUIRED'],
      ['TOPIC', ['billing'], 'INVALID'],
      ['TOPIC', [TOPIC, TOPIC.toUpperCase()], 'REPEATED'],
      ['PRIORITY', ['HUGE'], 'INVALID'],
      ['PRIORITY', [null], 'INVALID'],
      ['STATUS_CATEGORY', ['DONE'], 'INVALID'],
      ['SOURCE', ['FAX'], 'INVALID'],
      ['TAG', Array.from({ length: MAX_REPORT_FILTER_VALUES + 1 }, (_, index) => `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`), 'TOO_MANY'],
    ])('refuses %s with %j', (by, values, reason) => {
      expect(refused({ filters: [{ by, values } as never] })).toEqual({ field: 'filters', reason });
    });

    it('takes «without» for what a ticket may not have, and one filter per dimension', () => {
      const filters = [
        { by: 'TOPIC', values: [TOPIC, null] },
        { by: 'ASSIGNEE', values: [null] },
        { by: 'PRODUCT_GROUP', values: [null] },
        { by: 'ALIAS', values: [TOPIC, null] },
        { by: 'CUSTOM_FIELD', fieldId: FIELD, values: ['norte', null] },
        { by: 'CUSTOM_FIELD', fieldId: OTHER_FIELD, values: ['true'] },
      ] as const;
      expect(expectOk(cardOf(CARD_ID, card({ filters }))).filters).toEqual(filters);

      expect(refused({ filters: [{ by: 'TOPIC', values: [TOPIC] }, { by: 'TOPIC', values: [null] }] })).toEqual({ field: 'filters', reason: 'REPEATED' });
    });

    it('stores ids in one letter case, so that they are found', () => {
      const made = expectOk(cardOf(CARD_ID, card({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: FIELD.toUpperCase() }], filters: [{ by: 'TOPIC', values: [TOPIC.toUpperCase()] }] })));

      expect(made.groupings).toEqual([{ by: 'CUSTOM_FIELD', fieldId: FIELD }]);
      expect(made.filters).toEqual([{ by: 'TOPIC', values: [TOPIC] }]);
    });
  });

  it('names the priorities and the sources of the tickets, all of them', () => {
    expect(REPORT_PRIORITIES).toEqual(TICKET_PRIORITIES);
    expect(REPORT_SOURCES).toEqual(TICKET_SOURCES);
  });

  describe('over several products (§8): only what means the same in all of them', () => {
    const field: ReportGrouping = { by: 'CUSTOM_FIELD', fieldId: FIELD };
    const shared: [ReportCardInput['measure'], ReportGrouping][] = [
      ...([{ by: 'TIME', step: 'WEEK' }, { by: 'OWN_PRODUCT' }, { by: 'STATUS_CATEGORY' }, { by: 'PRIORITY' }, { by: 'SOURCE' }, { by: 'COMPANY' }, { by: 'PRODUCT_GROUP' }, { by: 'ALIAS' }, field] as const).map((by): [ReportCardInput['measure'], ReportGrouping] => ['TICKETS_CREATED', by]),
      ['ESCALATIONS_OPENED', { by: 'OWN_PRODUCT' }],
      ['ESCALATIONS_OPENED', { by: 'TEAM' }],
      ['REQUESTS_SENT', { by: 'OWN_PRODUCT' }],
      ['REQUESTS_SENT', { by: 'PRODUCT' }],
    ];
    it.each(shared)('%s by %j', (measure, by) => {
      expect(expectOk(cardOf(CARD_ID, card({ measure, groupings: [by], shape: 'TABLE' }), 'ORGANIZATION')).groupings).toEqual([by]);
    });

    it.each<Extract<ReportDimension, 'STATUS' | 'TOPIC' | 'TAG' | 'ASSIGNEE' | 'TEAM' | 'PRODUCT'>>(['STATUS', 'TOPIC', 'TAG', 'ASSIGNEE', 'TEAM', 'PRODUCT'])('refuses its tickets by %s, grouped or filtered', (by) => {
      const grouped = cardOf(CARD_ID, card({ groupings: [{ by }] }), 'ORGANIZATION');
      const filtered = cardOf(CARD_ID, card({ groupings: [], shape: 'TABLE', filters: [{ by, values: [TOPIC] }] }), 'ORGANIZATION');
      expect(expectErr(grouped, InvalidReportCardError)).toMatchObject({ field: 'groupings', reason: 'NOT_FOR_MEASURE' });
      expect(expectErr(filtered, InvalidReportCardError)).toMatchObject({ field: 'filters', reason: 'NOT_FOR_MEASURE' });
    });

    it('filters by its products, and never by none: a ticket always has one', () => {
      const filters = [{ by: 'OWN_PRODUCT' as const, values: [TOPIC.toUpperCase()] }];
      expect(expectOk(cardOf(CARD_ID, card({ groupings: [], shape: 'TABLE', filters }), 'ORGANIZATION')).filters).toEqual([{ by: 'OWN_PRODUCT', values: [TOPIC] }]);
      const without = cardOf(CARD_ID, card({ groupings: [], shape: 'TABLE', filters: [{ by: 'OWN_PRODUCT', values: [null] }] }), 'ORGANIZATION');
      expect(expectErr(without, InvalidReportCardError)).toMatchObject({ field: 'filters', reason: 'INVALID' });
    });

    it.each(['TICKETS_CREATED', 'ESCALATIONS_OPENED', 'REQUESTS_SENT'] as const)('the product itself is no grouping of %s in a dashboard of one product', (measure) => {
      expect(refused({ measure, groupings: [{ by: 'OWN_PRODUCT' }] })).toEqual({ field: 'groupings', reason: 'NOT_FOR_MEASURE' });
    });
  });

  it('knows when its figures are about agents, grouped or filtered (ADR-0192 §4)', () => {
    const about = (over: Partial<ReportCardInput>): boolean => isAboutAssignees(expectOk(cardOf(CARD_ID, card(over))));

    expect(about({})).toBe(false);
    expect(about({ groupings: [{ by: 'ASSIGNEE' }] })).toBe(true);
    expect(about({ groupings: [{ by: 'TOPIC' }, { by: 'ASSIGNEE' }] })).toBe(true);
    expect(about({ filters: [{ by: 'ASSIGNEE', values: [null] }] })).toBe(true);
  });
});
