// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { MigrationPass } from '../../../utils/ticket-migration-view';
import TicketMigrationProgress from '../TicketMigrationProgress.vue';

const pass = (extra: Partial<MigrationPass> = {}): MigrationPass => ({
  id: 'm1',
  toVersion: 3,
  state: 'RUNNING',
  ticketCount: 40,
  passedCount: 12,
  statusChangedCount: 3,
  refusedCount: 0,
  refused: [],
  requestedAt: '2026-12-11T10:00:00.000Z',
  finishedAt: null,
  ...extra,
});
const show = (migration: MigrationPass) => mount(TicketMigrationProgress, { props: { pass: migration }, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });

describe('the progress of a pass', () => {
  it('says how far it is while it runs, as a progress bar, counting the tickets left on their version too', () => {
    const wrapper = show(pass({ passedCount: 10, refusedCount: 2 }));
    expect(wrapper.get('[data-part="running"]').text()).toBe('Pasando tickets: 12 de 40');
    const bar = wrapper.get('progress');
    expect(bar.attributes('value')).toBe('12');
    expect(bar.attributes('max')).toBe('40');
    expect(wrapper.find('[data-part="result"]').exists()).toBe(false);
  });

  it('says the result when it completed: how many passed and how many changed status', () => {
    const wrapper = show(pass({ state: 'COMPLETED', passedCount: 40, statusChangedCount: 3, finishedAt: '2026-12-11T10:05:00.000Z' }));
    expect(wrapper.get('[data-part="result"]').text()).toContain('40 tickets pasaron a la versión 3.');
    expect(wrapper.get('[data-part="result"]').text()).toContain('3 cambiaron de estado.');
    expect(wrapper.find('progress').exists()).toBe(false);
    expect(wrapper.find('[data-part="refused"]').exists()).toBe(false);
  });

  it('says it in the singular, and leaves out the status change when none changed', () => {
    const wrapper = show(pass({ state: 'COMPLETED', ticketCount: 1, passedCount: 1, statusChangedCount: 0 }));
    expect(wrapper.get('[data-part="result"]').text()).toBe('1 ticket pasó a la versión 3.');
  });

  it('lists the tickets that could not pass by number, each with a link to it and the reason in words', () => {
    const wrapper = show(
      pass({
        state: 'COMPLETED',
        passedCount: 38,
        refusedCount: 2,
        refused: [
          { ticketId: 't1', number: 'TD-12', code: 'OPEN_ESCALATIONS' },
          { ticketId: 't2', number: 'TD-15', code: 'SOMETHING_NEW' },
        ],
      }),
    );
    expect(wrapper.get('[data-part="refused-title"]').text()).toBe('2 no se pudieron pasar:');
    const rows = wrapper.findAll('[data-part="refused-ticket"]');
    expect(rows.map((row) => row.get('a').text())).toEqual(['TD-12', 'TD-15']);
    expect(rows.map((row) => row.get('a').attributes('href'))).toEqual(['/inbox/t1', '/inbox/t2']);
    expect(rows[0]!.text()).toContain(es.config.workflow.migration.reasons.OPEN_ESCALATIONS);
    expect(rows[1]!.text()).toContain(es.config.workflow.migration.reasons.unknown); // a code the panel does not know falls back to the generic reason
    expect(wrapper.find('[data-part="refused-more"]').exists()).toBe(false);
  });

  it('says how many more there are than the ones listed', () => {
    const wrapper = show(pass({ state: 'COMPLETED', refusedCount: 130, refused: [{ ticketId: 't1', number: 'TD-12', code: 'CONCURRENT_MODIFICATION' }] }));
    expect(wrapper.get('[data-part="refused-title"]').text()).toBe('130 no se pudieron pasar:');
    expect(wrapper.get('[data-part="refused-more"]').text()).toBe('y 129 más');
  });

  it('says another version was published when the pass was superseded, and what was passed until then', () => {
    const wrapper = show(pass({ state: 'SUPERSEDED', passedCount: 20 }));
    expect(wrapper.get('[data-part="superseded"]').text()).toBe(es.config.workflow.migration.superseded);
    expect(wrapper.get('[data-part="result"]').text()).toContain('20 tickets pasaron a la versión 3.');
    expect(wrapper.find('progress').exists()).toBe(false);
  });
});
