// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { WIZARD_STEPS } from '../../../utils/zendesk-import';
import type { StepStatus, WizardStep } from '../../../utils/zendesk-import';
import ZendeskSteps from '../ZendeskSteps.vue';

const STATUSES: Record<WizardStep, StepStatus> = {
  connect: { kind: 'done', reason: 'done' },
  map: { kind: 'attention', reason: 'unmappedBrands', count: 3 },
  preview: { kind: 'waiting', reason: 'needsMapping' },
  import: { kind: 'waiting', reason: 'needsMapping' },
  cutover: { kind: 'waiting', reason: 'needsImport' },
  finish: { kind: 'open', reason: 'available' },
};
const make = (props: Record<string, unknown> = {}) =>
  mount(ZendeskSteps, { props: { step: 'map', statuses: STATUSES, available: ['connect', 'map', 'finish'], ...props }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the steps of the Zendesk import', () => {
  it('keeps the six steps of ADR-0079 §1, in their order', () => {
    const wrapper = make();

    expect(wrapper.findAll('li').map((item) => item.get('button').attributes('data-part'))).toEqual(WIZARD_STEPS.map((name) => `step-${name}`));
    wrapper.unmount();
  });

  it('says the state of every step in words, and of the current one as the current step', () => {
    const wrapper = make();

    expect(wrapper.get('[data-part="step-connect"] [data-part="step-status"]').text()).toBe(es.zendeskImport.stepStatus.done);
    expect(wrapper.get('[data-part="step-map"] [data-part="step-status"]').text()).toBe('3 marcas sin mapear');
    expect(wrapper.get('[data-part="step-cutover"] [data-part="step-status"]').text()).toBe(es.zendeskImport.stepStatus.needsImport);
    expect(wrapper.get('[aria-current="step"]').attributes('data-part')).toBe('step-map');
    wrapper.unmount();
  });

  it('gives each state its own mark, so the state never rests on colour or position', () => {
    const wrapper = make();
    const mark = (name: string) => wrapper.get(`[data-part="step-${name}"] [data-part="step-mark"]`);

    expect(mark('connect').attributes('data-kind')).toBe('done');
    expect(mark('connect').find('svg').exists()).toBe(true);
    expect(mark('map').attributes('data-kind')).toBe('attention');
    expect(mark('map').find('svg').exists()).toBe(true);
    expect(mark('preview').text()).toBe('3');
    expect(mark('preview').attributes('aria-hidden')).toBe('true');
    wrapper.unmount();
  });

  it('disables only the steps the wizard does not offer, and emits the one chosen', async () => {
    const wrapper = make();

    expect(wrapper.get('[data-part="step-preview"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-part="step-finish"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-part="step-finish"]').trigger('click');

    expect(wrapper.emitted('choose')).toEqual([['finish']]);
    wrapper.unmount();
  });

  it('sums the steps up for a phone: where it stands, how many are done and what the current one says', () => {
    const wrapper = make();

    const now = wrapper.get('[data-part="steps-now"]');
    expect(now.text()).toContain('Paso 2 de 6 · 1 hecho');
    expect(now.text()).toContain(es.zendeskImport.steps.map);
    expect(now.text()).toContain('3 marcas sin mapear');
    wrapper.unmount();
  });

  it('offers the steps in a select that names each state and disables what the wizard does not offer', async () => {
    const wrapper = make();

    const options = wrapper.get('[data-part="steps-select"] select').findAll('option');
    expect(options.map((option) => option.text())).toEqual([
      es.zendeskImport.stepsGoTo,
      `1. ${es.zendeskImport.steps.connect}: ${es.zendeskImport.stepStatus.done}`,
      `2. ${es.zendeskImport.steps.map}: 3 marcas sin mapear`,
      `3. ${es.zendeskImport.steps.preview}: ${es.zendeskImport.stepStatus.needsMapping}`,
      `4. ${es.zendeskImport.steps.import}: ${es.zendeskImport.stepStatus.needsMapping}`,
      `5. ${es.zendeskImport.steps.cutover}: ${es.zendeskImport.stepStatus.needsImport}`,
      `6. ${es.zendeskImport.steps.finish}: ${es.zendeskImport.stepStatus.available}`,
    ]);
    expect(options[3]?.attributes('disabled')).toBeDefined();
    expect(options[6]?.attributes('disabled')).toBeUndefined();

    await wrapper.get('[data-part="steps-select"] select').setValue('finish');
    expect(wrapper.emitted('choose')).toEqual([['finish']]);
    wrapper.unmount();
  });
});
