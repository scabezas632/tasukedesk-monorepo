// @vitest-environment happy-dom
import type { ReportCard, ReportCardResult } from '@tasuke/sdk';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { group, NONE, reportCard, reportResult, value } from '../../../../test-support/reports';
import type { ResultContent } from '../../../../test-support/reports';
import DashboardCard from '../DashboardCard.vue';

/** One card of a dashboard (ADR-0192): the form it draws its figures in, the table and the file of the same figures, and the tickets behind each one. */
const BY_TOPIC: ResultContent = { groupings: [{ by: 'TOPIC' }], groups: [group([value('t1', 'Facturación')], 5), group([NONE], 2)] };
const BY_WEEK: ResultContent = {
  groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }],
  groups: [group([value('2026-12-07'), value('HIGH')], 3), group([value('2026-12-07'), value('LOW')], 0), group([value('2026-12-14'), value('HIGH')], 0), group([value('2026-12-14'), value('LOW')], 4)],
};
const problem = (code: string) => Object.assign(new Error('refused'), { data: { data: { code } } });

async function show(card: Partial<ReportCard>, answer: ReportCardResult | Error, preview = false) {
  const load = vi.fn(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
  const wrapper = mount(DashboardCard, { attachTo: document.body, props: { card: reportCard(card), load, loadKey: 'a', preview } });
  await flushPromises();
  return { wrapper, load };
}
const marks = (wrapper: Awaited<ReturnType<typeof show>>['wrapper']) => wrapper.findAll('[data-part="report-mark"]');
const names = (wrapper: Awaited<ReturnType<typeof show>>['wrapper']) => marks(wrapper).map((mark) => mark.attributes('aria-label'));
async function choose(wrapper: Awaited<ReturnType<typeof show>>['wrapper'], part: string): Promise<void> {
  await wrapper.get('[data-part="card-menu"]').trigger('click');
  await flushPromises();
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
}
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('a card of a dashboard', () => {
  it('says what it measures and by how many filters', async () => {
    const { wrapper } = await show({ filters: [{ by: 'TOPIC', values: ['a'] }, { by: 'PRIORITY', values: ['HIGH'] }] }, reportResult(BY_TOPIC));
    expect(wrapper.get('h2').text()).toBe('Creados por tema');
    expect(wrapper.get('[data-part="card-summary"]').text().replaceAll(/\s+/g, ' ')).toBe('Tickets creados por tema · 2 filtros');
  });

  it('draws a bar for each group, which says its figure and opens its tickets', async () => {
    const { wrapper } = await show({}, reportResult(BY_TOPIC));
    expect(names(wrapper)).toEqual(['Facturación: 5', 'Sin tema: 2']);
    await marks(wrapper)[1]?.trigger('click');
    expect(wrapper.emitted('open')).toEqual([[{ group: group([NONE], 2).id, about: 'Sin tema', figure: '2' }]]);
  });

  it('draws every bar of a card that is not saved, and opens none', async () => {
    const pieces = async (answer: ResultContent) => (await show({}, reportResult(answer), true)).wrapper.findAll('[data-part="report-bar"]').map((bar) => [bar.attributes('aria-label'), bar.element.tagName]);
    expect(await pieces(BY_TOPIC)).toEqual([['Facturación: 5', 'DIV'], ['Sin tema: 2', 'DIV']]);
    const stacked: ResultContent = { groupings: [{ by: 'TOPIC' }, { by: 'PRIORITY' }], groups: [group([value('t1', 'Facturación'), value('HIGH')], 3), group([value('t1', 'Facturación'), value('LOW')], 1)] };
    expect(await pieces(stacked)).toEqual([['Facturación, Alta: 3', 'DIV'], ['Facturación, Baja: 1', 'DIV']]);
    const inTime = await show({ groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }] }, reportResult(BY_WEEK), true);
    expect(inTime.wrapper.findAll('path[role="img"]')).toHaveLength(2);
    expect(inTime.wrapper.find('[role="button"]').exists()).toBe(false);
  });

  it('draws a chart over time as tall as the room its card has for it', async () => {
    let tell: ((entries: { contentRect: { width: number; height: number } }[]) => void) | undefined;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: typeof tell) { tell = callback; }
      observe() { tell?.([{ contentRect: { width: 800, height: 436 } }]); }
      disconnect() { /* nothing to stop */ }
    });
    const { wrapper } = await show({ groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }] }, reportResult(BY_WEEK));
    vi.unstubAllGlobals();
    expect([wrapper.get('svg').attributes('width'), wrapper.get('svg').attributes('height')]).toEqual(['800', '436']);
  });

  it('draws columns over time with their legend, and no mark where nothing was counted', async () => {
    const { wrapper } = await show({ groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }] }, reportResult(BY_WEEK));
    expect(names(wrapper)).toEqual(['Semana del 7 dic, Alta: 3', 'Semana del 14 dic, Baja: 4']);
    expect(wrapper.get('[data-part="report-legend"]').text()).toContain('Alta');
  });

  it('says in every form how many groups the table and the file leave out', async () => {
    const answer = reportResult(BY_TOPIC);
    const { wrapper } = await show({}, { ...answer, figures: answer.figures === null ? null : { ...answer.figures, groupsLeftOut: 3 } });
    expect(wrapper.text()).toContain('La tabla y el CSV no incluyen los 3 grupos más pequeños.');
    await choose(wrapper, 'card-as-table');
    expect(wrapper.text()).toContain('La tabla y el CSV no incluyen los 3 grupos más pequeños.');
  });

  it('is one stop of the keyboard: the arrows go through the marks and Enter opens the tickets', async () => {
    const { wrapper } = await show({ shape: 'LINE', groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }] }, reportResult(BY_WEEK));
    expect(marks(wrapper).map((mark) => mark.attributes('tabindex'))).toEqual(['0', '-1']);
    (marks(wrapper)[0]?.element as SVGElement).focus();
    await marks(wrapper)[0]?.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Semana del 14 dic, Baja: 4');
    expect(wrapper.get('[data-part="report-tip"]').text()).toContain('Semana del 14 dic');
    await marks(wrapper)[1]?.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('open')?.[0]).toMatchObject([{ about: 'Semana del 14 dic · Baja', figure: '4' }]);
  });

  it('shows one figure, and tells what was not measured from a zero', async () => {
    const measured = await show({ shape: 'FIGURE', groupings: [], measure: 'RESOLUTION_TIME', hours: 'ELAPSED' }, reportResult({ measure: 'RESOLUTION_TIME', hours: 'ELAPSED', total: { count: 4, medianSeconds: 5400, averageSeconds: 7200 } }));
    expect(measured.wrapper.text()).toContain('1h 30m');
    expect(measured.wrapper.text()).toContain('Promedio 2h · 4 medidos');
    await marks(measured.wrapper)[0]?.trigger('click');
    expect(measured.wrapper.emitted('open')).toEqual([[{ about: '', figure: '1h 30m' }]]);
    const none = await show({ shape: 'FIGURE', groupings: [], measure: 'RESOLUTION_TIME' }, reportResult({ measure: 'RESOLUTION_TIME', total: { count: 0, medianSeconds: null, averageSeconds: null } }));
    expect(none.wrapper.text()).toContain('—');
    expect(none.wrapper.text()).toContain('Sin datos');
    expect(marks(none.wrapper)).toHaveLength(0);
  });

  it('is also a table, with the same figures and the total, and goes back to the chart', async () => {
    const { wrapper } = await show({}, reportResult(BY_TOPIC));
    await choose(wrapper, 'card-as-table');
    expect(wrapper.findAll('[data-part="report-row"], tfoot tr').map((row) => row.findAll('th, td').map((cell) => cell.text()))).toEqual([['Facturación', '5'], ['Sin tema', '2'], ['Total', '7']]);
    await marks(wrapper)[0]?.trigger('click');
    expect(wrapper.emitted('open')?.[0]).toMatchObject([{ about: 'Facturación', figure: '5' }]);
    await choose(wrapper, 'card-as-table');
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('downloads the table under the name of the card and its days', async () => {
    const saved: { name: string; blob?: Blob } = { name: '' };
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved.blob = blob as Blob;
      return 'blob:x';
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.name = this.download;
    });
    const { wrapper } = await show({}, reportResult(BY_TOPIC));
    await choose(wrapper, 'card-csv');
    expect(saved.name).toBe('Creados por tema 2026-12-01 2026-12-31.csv');
    expect(await saved.blob?.text()).toContain('Facturación;5');
  });

  it('says why the parts can be over the total, and that imported tickets are not counted', async () => {
    const answer = reportResult({ ...BY_TOPIC, overlaps: true });
    const { wrapper } = await show({}, { ...answer, figures: answer.figures && { ...answer.figures, importedLeftOut: true } });
    expect(wrapper.get('[data-part="card-notes"]').text()).toBe('Un ticket puede estar en más de un grupo, así que la suma puede superar el total. No cuenta los tickets importados.');
  });

  it('says that there is nothing, that a part of it is gone or that the period is too long, each in its words', async () => {
    expect((await show({}, reportResult({ groupings: [{ by: 'TOPIC' }] }))).wrapper.get('[data-part="card-empty"]').text()).toBe('Sin datos en estos días.');
    const gone = await show({}, reportResult({ figures: null, missing: [{ part: 'GROUPING', by: 'CUSTOM_FIELD', fieldId: 'f' }] }));
    expect(gone.wrapper.get('[data-part="card-missing"]').text()).toBe('Esta tarjeta agrupa por un dato que ya no existe en el producto (campo del formulario).');
    expect(gone.wrapper.find('[data-part="card-menu"]').exists()).toBe(false);
    expect((await show({}, problem('REPORT_PERIOD_TOO_LARGE'))).wrapper.text()).toContain('Elige un periodo más corto');
  });

  it('offers to try again when it fails, and never shows old figures under new days', async () => {
    const { wrapper, load } = await show({}, problem('UNKNOWN'));
    load.mockResolvedValue(reportResult(BY_TOPIC));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(names(wrapper)).toHaveLength(2);
    let answer: (result: ReportCardResult) => void = () => undefined;
    load.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await wrapper.setProps({ loadKey: 'b' });
    expect(marks(wrapper)).toHaveLength(0);
    answer(reportResult(BY_TOPIC));
    await flushPromises();
    expect(marks(wrapper)).toHaveLength(2);
  });
});
