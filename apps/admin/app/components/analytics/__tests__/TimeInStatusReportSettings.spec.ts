// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import TimeInStatusReportSettings from '../TimeInStatusReportSettings.vue';

function make(canChange: boolean, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: true }))) {
  const wrapper = mount(TimeInStatusReportSettings, { props: { productId: 'p1', minimumRole: 'SUPERVISOR', canChange, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
const select = (wrapper: ReturnType<typeof make>['wrapper']) => wrapper.get('[data-part="time-in-status-minimum-role"] select');

/** ADR-0114 decision 12: who reads the report is the product's choice, a setting of its own apart from the CSAT one, and only the PRODUCT_ADMIN changes it. */
describe('who reads the time in status report', () => {
  it('shows the control to the PRODUCT_ADMIN with the role that is saved and the three roles to choose from', () => {
    const { wrapper } = make(true);
    expect((select(wrapper).element as HTMLSelectElement).value).toBe('SUPERVISOR');
    expect(select(wrapper).findAll('option').map((option) => option.attributes('value'))).toEqual(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
    expect(wrapper.text()).toContain(es.config.timeInStatusReport.label);
    expect(wrapper.text()).toContain(es.config.timeInStatusReport.hint);
    wrapper.unmount();
  });

  it('shows nothing to anyone else', () => {
    const { wrapper } = make(false);
    expect(wrapper.find('[data-part="time-in-status-minimum-role"]').exists()).toBe(false);
    expect(wrapper.text()).toBe('');
    wrapper.unmount();
  });

  it('saves the role chosen', async () => {
    const { wrapper, submit } = make(true);
    await select(wrapper).setValue('AGENT');
    await flushPromises();
    expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: 'timeInStatusReport.configure', productId: 'p1', minimumRole: 'AGENT' });
    wrapper.unmount();
  });

  it('says why the API refused the change and shows the saved role again', async () => {
    const { wrapper } = make(true, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' })));
    await select(wrapper).setValue('AGENT');
    await flushPromises();
    expect(wrapper.get('[data-part="time-in-status-minimum-role-error"]').text()).toContain(es.errors.PRODUCT_ADMINISTRATION_NOT_ALLOWED);
    expect((select(wrapper).element as HTMLSelectElement).value).toBe('SUPERVISOR');
    wrapper.unmount();
  });
});
