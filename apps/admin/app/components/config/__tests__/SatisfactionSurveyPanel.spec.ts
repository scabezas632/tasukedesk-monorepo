// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { SatisfactionSurveySettings } from '@tasuke/sdk';
import SatisfactionSurveyPanel from '../SatisfactionSurveyPanel.vue';

const DEFAULT_TEMPLATE = 'Hola {{contact.firstName}}, valora en {{survey.link}}';
const settings: SatisfactionSurveySettings = {
  enabled: true,
  delayHours: 24,
  frequencyCapDays: 7,
  scale: 'THUMBS',
  lowRatingBellEnabled: true,
  lowRatingReasons: [],
  template: DEFAULT_TEMPLATE,
  defaultTemplate: DEFAULT_TEMPLATE,
};
const ok: ConfigOutcome = { ok: true };

function panel(submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve(ok))) {
  const wrapper = mount(SatisfactionSurveyPanel, { props: { productId: 'p', productName: 'Acme', settings, submit }, attachTo: document.body });
  return { wrapper, submit };
}

describe('the satisfaction survey editor (ADR-0086 §1)', () => {
  it('refuses zero delay hours and does not save', async () => {
    const { wrapper, submit } = panel();
    const delay = wrapper.get('[data-part="csat-delay-hours"] input');
    await delay.setValue('0');
    expect(wrapper.text()).toContain(es.config.satisfactionSurvey.delayHoursInvalid.replace('{min}', '1').replace('{max}', '720'));
    expect(wrapper.get('[data-part="csat-save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('clears a numeric field to empty, shows the error and never the literal NaN, and blocks save', async () => {
    const { wrapper, submit } = panel();
    const delay = wrapper.get('[data-part="csat-delay-hours"] input');
    await delay.setValue('');
    expect((delay.element as HTMLInputElement).value).toBe('');
    expect(wrapper.text()).toContain(es.config.satisfactionSurvey.delayHoursInvalid.replace('{min}', '1').replace('{max}', '720'));
    expect(wrapper.get('[data-part="csat-save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('refuses an out-of-range frequency cap and does not save', async () => {
    const { wrapper, submit } = panel();
    const cap = wrapper.get('[data-part="csat-frequency-cap"] input');
    await cap.setValue('366');
    expect(wrapper.text()).toContain(es.config.satisfactionSurvey.frequencyCapDaysInvalid.replace('{min}', '0').replace('{max}', '365'));
    expect(wrapper.get('[data-part="csat-save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('sends the configured body when the numbers are valid', async () => {
    const { wrapper, submit } = panel();
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'satisfactionSurvey.configure',
      productId: 'p',
      body: {
        enabled: true,
        delayHours: 24,
        frequencyCapDays: 7,
        scale: 'THUMBS',
        lowRatingBellEnabled: true,
        lowRatingReasons: [],
        template: DEFAULT_TEMPLATE,
      },
    });
    wrapper.unmount();
  });
});
