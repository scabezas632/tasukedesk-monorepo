// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { aRun } from '../../../test-support/zendesk';
import ZendeskRunStep from '../ZendeskRunStep.vue';

const make = (props: Record<string, unknown>) => mount(ZendeskRunStep, { props: { kind: 'import', run: null, resumedFromRunId: null, otherActive: false, canStart: true, ...props }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('a run step of the Zendesk import (ADR-0079 §4, §5, §6)', () => {
  it('starts an import without the closed tickets unless the advanced option is checked', async () => {
    const wrapper = make({});
    expect((wrapper.get('[data-part="zendesk-include-closed"] input').element as HTMLInputElement).checked).toBe(false);

    await wrapper.get('[data-part="zendesk-start"]').trigger('click');
    await wrapper.get('[data-part="zendesk-include-closed"] input').setValue(true);
    await wrapper.get('[data-part="zendesk-start"]').trigger('click');

    expect(wrapper.emitted('start')).toEqual([[{ includeClosed: false }], [{ includeClosed: true }]]);
    expect(wrapper.text()).toContain(es.zendeskImport.run.none);
    wrapper.unmount();
  });

  // ADR-0079 «Actualización (2026-10-25)»: the created-since cutoff of a first run, as the browser's local midnight of the chosen day.
  it.each(['preview', 'import'] as const)('starts a %s from a creation date when one is chosen, and from the beginning without it', async (kind) => {
    const wrapper = make({ kind });
    const field = wrapper.get('[data-part="zendesk-created-since"] input');
    expect(field.attributes('type')).toBe('date');
    expect(wrapper.text()).toContain(es.zendeskImport.run.createdSince.label);

    await wrapper.get('[data-part="zendesk-start"]').trigger('click');
    await field.setValue('2025-06-01');
    await wrapper.get('[data-part="zendesk-start"]').trigger('click');

    expect(wrapper.emitted('start')).toEqual([[{ includeClosed: false }], [{ includeClosed: false, createdSince: new Date(2025, 5, 1).toISOString() }]]);
    wrapper.unmount();
  });

  it('stops the date picker at the current local day, also after midnight passes while the page stays open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 9, 25, 23, 59, 0));
      const wrapper = make({ kind: 'import' });
      const field = wrapper.get('[data-part="zendesk-created-since"] input');
      expect(field.attributes('max')).toBe('2026-10-25');

      vi.setSystemTime(new Date(2026, 9, 26, 0, 1, 0));
      await field.trigger('focusin');

      expect(field.attributes('max')).toBe('2026-10-26');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers no creation date on the cutover, which keeps the cutoff of the import it resumes', () => {
    const wrapper = make({ kind: 'cutover' });
    expect(wrapper.find('[data-part="zendesk-created-since"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the cutoff of a run, and labels every left-out reason keeping its code', () => {
    const counters = { ...aRun().counters, leftOut: { created_before_start: 4, unmapped_brand: 2, something_new: 1 } };
    const wrapper = make({ run: aRun({ state: 'COMPLETED', createdSince: '2025-06-01T03:00:00.000Z', counters }) });

    expect(wrapper.get('[data-part="run-created-since"]').text()).toContain('2025');
    const leftOut = wrapper.get('[data-part="counter-leftOut"]').text();
    expect(leftOut).toContain(`${es.zendeskImport.run.leftOutReasons.created_before_start} (created_before_start): 4`);
    expect(leftOut).toContain(`${es.zendeskImport.run.leftOutReasons.unmapped_brand} (unmapped_brand): 2`);
    expect(leftOut).toContain('something_new: 1');
    wrapper.unmount();
  });

  it('shows no cutoff for a run without one', () => {
    const wrapper = make({ run: aRun({ state: 'COMPLETED' }) });
    expect(wrapper.find('[data-part="run-created-since"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the progress of an active run with its counters, phase and state, and starts nothing while it runs', () => {
    const run = aRun({ state: 'RUNNING', phase: 'IMPORTING', counters: { ...aRun().counters, collected: 120, imported: 40, rejected: { no_requester: 2, closed: 1 } } });
    const wrapper = make({ run });

    const progress = wrapper.get('[data-part="zendesk-progress"]');
    expect(progress.get('[data-part="run-state"]').text()).toBe(es.zendeskImport.run.state.RUNNING);
    expect(progress.text()).toContain(es.zendeskImport.run.phase.IMPORTING);
    expect(progress.get('[data-part="counter-collected"]').text()).toContain('120');
    expect(progress.get('[data-part="counter-imported"]').text()).toContain('40');
    expect(progress.get('[data-part="counter-rejected"]').text()).toContain('3');
    expect(progress.text()).toContain(es.zendeskImport.run.polling);
    expect(wrapper.find('[data-part="zendesk-start"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('counts what a preview would do instead of what it did', () => {
    const run = aRun({ dryRun: true, state: 'COMPLETED', counters: { ...aRun().counters, wouldImport: 7, wouldUpdate: 2 } });
    const wrapper = make({ kind: 'preview', run });

    expect(wrapper.get('[data-part="counter-wouldImport"]').text()).toContain('7');
    expect(wrapper.find('[data-part="counter-imported"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('asks before cancelling a run, and says once the cancellation was asked', async () => {
    const wrapper = make({ run: aRun() });

    await wrapper.get('[data-part="zendesk-cancel"]').trigger('click');
    expect(wrapper.emitted('cancel')).toBeUndefined();
    await wrapper.get('dialog [data-part="zendesk-confirm-cancel"]').trigger('click');
    expect(wrapper.emitted('cancel')).toHaveLength(1);

    await wrapper.setProps({ run: aRun({ cancelRequested: true }) });
    expect(wrapper.find('[data-part="zendesk-cancel"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="run-cancelling"]').classes()).toContain('notice--fact');
    expect(wrapper.get('[data-part="run-cancelling"]').text()).toBe(es.zendeskImport.run.cancelling);
    wrapper.unmount();
  });

  it('says why a run failed, by its reason code', () => {
    const wrapper = make({ run: aRun({ state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED', finishedAt: '2026-10-23T13:00:00.000Z' }) });
    expect(wrapper.get('[data-part="run-failure"]').text()).toBe(es.zendeskImport.run.failure.RETRIES_EXHAUSTED);
    wrapper.unmount();
  });

  it('blocks a start while a run of another step is active', async () => {
    const wrapper = make({ otherActive: true });
    expect(wrapper.get('[data-part="zendesk-start"]').attributes('aria-disabled') ?? wrapper.get('[data-part="zendesk-start"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain(es.zendeskImport.run.busy);

    await wrapper.get('[data-part="zendesk-start"]').trigger('click');

    expect(wrapper.emitted('start')).toBeUndefined();
    wrapper.unmount();
  });

  // P5 review: a confirmation left open must not cancel a run that ended meanwhile, or another run the step now shows.
  it.each([
    ['ends', () => aRun({ state: 'COMPLETED', finishedAt: '2026-10-23T13:00:00.000Z' })],
    ['is replaced by another run', () => aRun({ id: '9b2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a99' })],
  ])('closes the cancel confirmation when the run %s', async (_, next) => {
    const wrapper = make({ run: aRun() });
    await wrapper.get('[data-part="zendesk-cancel"]').trigger('click');
    expect(wrapper.find('dialog[open]').exists()).toBe(true);

    await wrapper.setProps({ run: next() });

    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    wrapper.unmount();
  });

  // P5 review: a counter the API did not send (an older answer) reads as zero instead of breaking the step.
  it('shows a missing counter as zero', () => {
    const counters: Partial<ReturnType<typeof aRun>['counters']> = { ...aRun().counters };
    delete counters.leftOut;
    delete counters.attachmentsSkipped;
    const wrapper = make({ run: aRun({ counters: counters as never }) });

    expect(wrapper.get('[data-part="counter-leftOut"]').text()).toContain('0');
    expect(wrapper.get('[data-part="counter-attachmentsSkipped"]').text()).toContain('0');
    wrapper.unmount();
  });

  it('explains the mail routing on the cutover, says where the pass resumes, and waits for a complete import', async () => {
    const wrapper = make({ kind: 'cutover', canStart: false });
    expect(wrapper.text()).toContain(es.zendeskImport.run.cutover.routing.title);
    expect(wrapper.text()).toContain('soporte@tuempresa.zendesk.com');
    expect(wrapper.text()).toContain(es.zendeskImport.run.cutover.needsImport);

    await wrapper.setProps({ canStart: true, run: aRun({ start: { kind: 'CURSOR' } }), resumedFromRunId: '9b2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a99' });
    expect(wrapper.text()).toContain(es.zendeskImport.run.start.cursor);
    expect(wrapper.get('[data-part="run-resumed"]').text()).toContain('9b2f6c1e');
    wrapper.unmount();
  });
});
