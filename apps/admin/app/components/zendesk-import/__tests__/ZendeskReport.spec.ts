// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { ZendeskImportRun } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { PagedListState } from '../../../utils/paged-list';
import { aRun, RUN_ID } from '../../../test-support/zendesk';
import ZendeskFinishStep from '../ZendeskFinishStep.vue';
import ZendeskReport from '../ZendeskReport.vue';
import type { ZendeskItemRow } from '../../../utils/zendesk-import';
import ZendeskRunHistory from '../ZendeskRunHistory.vue';

const listOf = <T,>(items: T[], overrides: Partial<PagedListState<T>> = {}): PagedListState<T> => ({ items, nextCursor: null, status: 'ready', error: undefined, loadingMore: false, loadMoreError: undefined, stale: false, ...overrides });
const ROWS: ZendeskItemRow[] = [
  { id: '41', zendeskId: '41', number: 'ACM-1', outcome: 'imported', attachmentsSkipped: [{ commentId: '9', fileName: 'invoice.pdf', reason: 'too_large' }] },
  { id: '42', zendeskId: '42', outcome: 'rejected', reason: 'no_requester', attachmentsSkipped: [] },
];
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the report of a run (ADR-0079 §5)', () => {
  const make = (items: PagedListState<ZendeskItemRow>, props: Record<string, unknown> = {}) => mount(ZendeskReport, { props: { run: aRun({ state: 'COMPLETED' }), items, outcome: '', reason: '', ...props }, attachTo: document.body });

  it('lists one row per ticket with its Zendesk and Tasuke numbers, outcome, reason and the files left out by name', () => {
    const wrapper = make(listOf(ROWS));
    const rows = wrapper.findAll('tbody tr');

    expect(rows).toHaveLength(2);
    expect(rows[0]?.text()).toContain('ACM-1');
    expect(rows[0]?.text()).toContain(es.zendeskImport.report.outcome.imported);
    expect(rows[0]?.text()).toContain('invoice.pdf');
    expect(rows[1]?.text()).toContain('no_requester');
    wrapper.unmount();
  });

  it('filters by outcome and reason code', async () => {
    const wrapper = make(listOf(ROWS));

    await wrapper.get('[data-part="report-outcome"] select').setValue('rejected');
    await wrapper.get('[data-part="report-reason"] input').setValue(' no_requester ');
    await wrapper.get('form').trigger('submit');

    expect(wrapper.emitted('filter')).toEqual([[{ outcome: 'rejected', reason: 'no_requester' }]]);
    wrapper.unmount();
  });

  it('reads the next page on request and offers the downloads of the whole report', async () => {
    const wrapper = make(listOf(ROWS, { nextCursor: 'c2' }));

    await wrapper.get('[data-part="report-more"]').trigger('click');

    expect(wrapper.emitted('loadMore')).toHaveLength(1);
    expect(wrapper.get('[data-part="report-csv"]').attributes('href')).toBe(`/api/imports/zendesk/runs/${RUN_ID}/report?format=csv`);
    expect(wrapper.get('[data-part="report-json"]').attributes('href')).toBe(`/api/imports/zendesk/runs/${RUN_ID}/report?format=json`);
    wrapper.unmount();
  });

  it('says that no ticket matches a filter, or that a run has none yet', () => {
    const filtered = make(listOf<ZendeskItemRow>([]), { outcome: 'failed' });
    expect(filtered.text()).toContain(es.zendeskImport.report.noMatch);
    filtered.unmount();
    const fresh = make(listOf<ZendeskItemRow>([]));
    expect(fresh.text()).toContain(es.zendeskImport.report.noItems);
    fresh.unmount();
  });

  it('says it could not read the tickets, by the code of the problem, with a retry', async () => {
    const wrapper = make(listOf<ZendeskItemRow>([], { status: 'error', error: { data: { data: { code: 'API_UNREACHABLE' } } } }));
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    await wrapper.get('[data-part="report-retry"]').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
    wrapper.unmount();
  });
});

describe('the runs of the organization', () => {
  const RUNS: ZendeskImportRun[] = [aRun({ state: 'COMPLETED' }), aRun({ id: '8b1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a22', dryRun: true, state: 'CANCELLED' })];

  it('lists the runs with their kind and state, and shows the report of the one chosen', async () => {
    const wrapper = mount(ZendeskRunHistory, { props: { runs: listOf(RUNS), selectedId: RUN_ID }, attachTo: document.body });

    expect(wrapper.findAll('li')[1]?.text()).toContain(`${es.zendeskImport.run.kind.preview} · ${es.zendeskImport.run.state.CANCELLED}`);
    expect(wrapper.findAll('li')[0]?.text()).toContain(es.zendeskImport.report.history.shown);
    await wrapper.get('[data-part="history-show-8b1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a22"]').trigger('click');

    expect(wrapper.emitted('select')).toEqual([['8b1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a22']]);
    wrapper.unmount();
  });
});

describe('the finish of the migration (ADR-0079 §7)', () => {
  it('asks before finishing, saying the token is deleted, and finishes only once confirmed', async () => {
    const wrapper = mount(ZendeskFinishStep, { props: { finishedAt: null, canFinish: true, brandCount: 2 }, attachTo: document.body });

    await wrapper.get('[data-part="zendesk-finish"]').trigger('click');
    expect(wrapper.emitted('finish')).toBeUndefined();
    expect(wrapper.get('dialog').text()).toContain(es.zendeskImport.finish.confirm.text);
    await wrapper.get('dialog [data-part="zendesk-confirm-finish"]').trigger('click');

    expect(wrapper.emitted('finish')).toHaveLength(1);
    wrapper.unmount();
  });

  it('cannot finish while a run is active', () => {
    const wrapper = mount(ZendeskFinishStep, { props: { finishedAt: null, canFinish: false, brandCount: 2 }, attachTo: document.body });
    expect(wrapper.get('[data-part="zendesk-finish"]').attributes('aria-disabled')).toBe('true');
    expect(wrapper.text()).toContain(es.zendeskImport.finish.busy);
    wrapper.unmount();
  });

  it('shows a finished migration as a read-only summary', () => {
    const wrapper = mount(ZendeskFinishStep, { props: { finishedAt: '2026-10-24T09:00:00.000Z', canFinish: false, brandCount: 2 }, attachTo: document.body });
    expect(wrapper.text()).toContain(es.zendeskImport.finish.done.title);
    expect(wrapper.text()).toContain('Marcas mapeadas: 2');
    expect(wrapper.find('[data-part="zendesk-finish"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
