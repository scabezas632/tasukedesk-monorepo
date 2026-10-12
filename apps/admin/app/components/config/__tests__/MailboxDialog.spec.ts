// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import MailboxDialog from '../MailboxDialog.vue';

const PRODUCT = { id: '00000000-0000-7000-8000-0000000000a1', name: 'Acme', prefix: 'ACM' };

function make(products: ReadonlyArray<typeof PRODUCT>, allowDefault: boolean) {
  const submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve({ ok: true }));
  const wrapper = mount(MailboxDialog, { props: { open: true, mailbox: undefined, products, allowDefault, submit }, attachTo: document.body });
  return { wrapper, submit };
}

/** Review round 2: the products of the dialog may arrive after it opened (the list is loading); a new mailbox must not fall back to the default one for it. */
describe('the dialog that registers a mailbox', () => {
  it('chooses the first product once the products arrive, never the default mailbox by accident', async () => {
    const { wrapper, submit } = make([], true);
    await wrapper.setProps({ products: [PRODUCT] });
    expect((wrapper.get('[data-part="owner"] select').element as HTMLSelectElement).value).toBe(PRODUCT.id);
    await wrapper.get('[data-part="address"] input').setValue('soporte@acme.example.com');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'mailbox.register', productId: PRODUCT.id }));
    wrapper.unmount();
  });

  it('keeps the owner a person chose when the products change afterwards', async () => {
    const other = { id: '00000000-0000-7000-8000-0000000000a2', name: 'Beta', prefix: 'BET' };
    const { wrapper } = make([PRODUCT, other], true);
    await wrapper.get('[data-part="owner"] select').setValue(other.id);
    await wrapper.setProps({ products: [PRODUCT, other, { id: '00000000-0000-7000-8000-0000000000a3', name: 'Gamma', prefix: 'GAM' }] });
    expect((wrapper.get('[data-part="owner"] select').element as HTMLSelectElement).value).toBe(other.id);
    wrapper.unmount();
  });
});
