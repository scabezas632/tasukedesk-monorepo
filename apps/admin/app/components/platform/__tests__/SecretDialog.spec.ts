// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import SecretDialog from '../SecretDialog.vue';

const make = (props: Record<string, unknown> = {}) => mount(SecretDialog, { props: { open: true, label: 'Backoffice', secret: 'tsk_abc_s3cret', ...props }, attachTo: document.body });
const writeText = vi.fn();
afterEach(() => {
  writeText.mockReset();
  document.body.innerHTML = '';
});
const withClipboard = (impl: () => Promise<void>) => {
  writeText.mockImplementation(impl);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
};

describe('the secret of a new API key', () => {
  it('shows it once, readable and selectable, with the warning that it will not be shown again', () => {
    const wrapper = make();
    const field = wrapper.get('input[readonly]');
    expect((field.element as HTMLInputElement).value).toBe('tsk_abc_s3cret');
    expect(field.attributes('aria-label')).toBe('Clave secreta de Backoffice');
    expect(wrapper.get('dialog').text()).toContain(es.platform.keys.secret.warning);
    wrapper.unmount();
  });

  it('copies it and says so', async () => {
    withClipboard(() => Promise.resolve());
    const wrapper = make();
    await wrapper.get('[data-part="copy"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('tsk_abc_s3cret');
    expect(wrapper.get('[data-part="copied"]').text()).toBe(es.platform.keys.secret.copied);
    wrapper.unmount();
  });

  it('says it could not copy, and leaves the secret there to copy by hand', async () => {
    withClipboard(() => Promise.reject(new Error('denied')));
    const wrapper = make();
    await wrapper.get('[data-part="copy"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="copy-failed"]').text()).toBe(es.platform.keys.secret.copyFailed);
    expect(wrapper.find('[data-part="copied"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('closes only with the button: Escape or the X do not lose a secret that was never copied', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="close"]').trigger('click');
    expect(wrapper.emitted('done')).toBeUndefined();
    expect(wrapper.get('[data-part="not-copied"]').text()).toContain(es.platform.keys.secret.warning);
    await wrapper.get('[data-part="done"]').trigger('click');
    expect(wrapper.emitted('done')).toHaveLength(1);
    wrapper.unmount();
  });

  it('lets Escape or the X close it once the secret was copied', async () => {
    withClipboard(() => Promise.resolve());
    const wrapper = make();
    await wrapper.get('[data-part="copy"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="close"]').trigger('click');
    expect(wrapper.emitted('done')).toHaveLength(1);
    wrapper.unmount();
  });

  it('forgets that it was copied, and the warning, when it opens for the next key', async () => {
    withClipboard(() => Promise.resolve());
    const wrapper = make();
    await wrapper.get('[data-part="copy"]').trigger('click');
    await flushPromises();
    await wrapper.setProps({ open: false, secret: undefined });
    await wrapper.setProps({ open: true, secret: 'tsk_other_one' });
    expect(wrapper.find('[data-part="copied"]').exists()).toBe(false);
    await wrapper.get('[data-part="close"]').trigger('click');
    expect(wrapper.emitted('done')).toBeUndefined();
    wrapper.unmount();
  });

  it('keeps no secret in the page once the parent has dropped it', async () => {
    const wrapper = make();
    await wrapper.setProps({ open: false, secret: undefined });
    expect(wrapper.html()).not.toContain('tsk_abc_s3cret');
    wrapper.unmount();
  });
});
