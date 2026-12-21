import { describe, expect, it } from 'vitest';
import { cleared, daysOf, withColumns, withDays, withField, withSla, withSubtopics, withValues, withoutCustomer } from '../filter-changes';
import { DEFAULT_FILTERS, OPENING_FILTERS } from '../ticket-query';
import type { Filters } from '../ticket-query';

const base: Filters = { sort: 'newest', priorities: ['URGENT'] };

describe('the changes of the filter bar', () => {
  it('set the values of a filter and take it off with the last one, the rest as it was', () => {
    expect(withValues(base, 'sources', ['EMAIL'])).toEqual({ ...base, sources: ['EMAIL'] });
    expect(withValues(base, 'priorities', [])).toEqual({ sort: 'newest' });
    expect(base).toEqual({ sort: 'newest', priorities: ['URGENT'] });
  });

  describe('the subtopics of a topic', () => {
    const topics = [{ id: 'parent', hasChildren: true }, { id: 'leaf', hasChildren: false }];
    const scoped: Filters = { sort: 'triage', topicIds: ['parent'], topicScope: 'subtree' };

    it('go in and out on their own', () => {
      expect(withSubtopics({ sort: 'triage', topicIds: ['parent'] }, true)).toEqual(scoped);
      expect(withSubtopics(scoped, false)).toEqual({ sort: 'triage', topicIds: ['parent'] });
    });

    it('stay while a topic left has some, and go with the last one that does', () => {
      expect(withValues(scoped, 'topicIds', ['parent', 'leaf'], topics)).toEqual({ sort: 'triage', topicIds: ['parent', 'leaf'], topicScope: 'subtree' });
      expect(withValues(scoped, 'topicIds', ['leaf'], topics)).toEqual({ sort: 'triage', topicIds: ['leaf'] });
      expect(withValues(scoped, 'topicIds', [], topics)).toEqual({ sort: 'triage' });
    });

    it('stay while a topic left is not known: unknown is not «without subtopics»', () => {
      expect(withValues(scoped, 'topicIds', ['leaf'], [])).toEqual({ sort: 'triage', topicIds: ['leaf'], topicScope: 'subtree' });
    });
  });

  it('turn «Vencidos» and «En riesgo» on and off, each on its own', () => {
    expect(withSla(base, 'breached', true)).toEqual({ ...base, breached: true });
    expect(withSla({ ...base, breached: true, atRisk: true }, 'breached', false)).toEqual({ ...base, atRisk: true });
  });

  it('turn days into the instants they cover in the zone, the last one included, and back', () => {
    const ranged = withDays(base, 'created', { start: '2026-11-01', end: '2026-11-30' }, 'America/Santiago');
    expect(ranged).toEqual({ ...base, createdFrom: '2026-11-01T03:00:00.000Z', createdTo: '2026-12-01T03:00:00.000Z' });
    expect(daysOf(ranged, 'created', 'America/Santiago')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(withDays(ranged, 'created', { start: '2026-11-05' }, 'UTC')).toEqual({ ...base, createdFrom: '2026-11-05T00:00:00.000Z' });
    expect(withDays(ranged, 'created', {}, 'UTC')).toEqual(base);
    expect(daysOf(base, 'solved', 'UTC')).toEqual({});
  });

  it('replace the clauses of one custom field and leave the others', () => {
    const one = { fieldId: 'f1', op: 'is', value: 'web' } as const;
    const two = { fieldId: 'f2', op: 'gte', value: '10' } as const;
    const both = withField(withField(base, 'f1', [one]), 'f2', [two]);
    expect(both).toEqual({ ...base, customFields: [one, two] });
    expect(withField(both, 'f1', [{ ...one, value: 'app' }])).toEqual({ ...base, customFields: [two, { ...one, value: 'app' }] });
    expect(withField(withField(both, 'f1', []), 'f2', [])).toEqual(base);
  });

  it('goes back to the statuses the view opens on without the customer, unless a status was chosen', () => {
    expect(withoutCustomer({ sort: 'triage', contactId: 'c' }, 'inbox')).toEqual(OPENING_FILTERS);
    expect(withoutCustomer({ sort: 'triage', contactId: 'c', statuses: ['SOLVED'] }, 'inbox')).toEqual({ sort: 'triage', statuses: ['SOLVED'] });
    expect(withoutCustomer({ sort: 'triage', contactId: 'c' }, 'discarded')).toEqual(DEFAULT_FILTERS);
  });

  it('clears every filter but the order and the columns, which are not filters', () => {
    const filters: Filters = { sort: 'priority', statuses: ['SOLVED'], number: 'IBU-7', breached: true, columns: ['f1'] };
    expect(cleared(filters, 'inbox')).toEqual({ ...OPENING_FILTERS, sort: 'priority', columns: ['f1'] });
    expect(cleared({ sort: 'triage', priorities: ['LOW'] }, 'discarded')).toEqual(DEFAULT_FILTERS);
    expect(withColumns(filters, [])).toEqual({ sort: 'priority', statuses: ['SOLVED'], number: 'IBU-7', breached: true });
  });
});
