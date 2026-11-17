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

/** ADR-0115 §4: editing a mailbox of an inactive product changes its settings only, never whose it is. */
describe('the dialog that edits a mailbox of an inactive product', () => {
  it('asks for no owner and saves without naming a product', async () => {
    const inactive = { id: '00000000-0000-7000-8000-0000000000a2', name: 'Beta', prefix: 'BET', active: false };
    const mailbox = { id: 'm1', address: 'soporte@beta.example.com', aliases: [], productId: inactive.id, isDefault: false, plusAddressing: false, mode: 'ACTIVE', status: 'CONNECTED', connectedAt: null, disconnectedAt: null, disconnectReason: null, lastSyncAt: null } as const;
    const submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve({ ok: true }));
    const wrapper = mount(MailboxDialog, { props: { open: true, mailbox: { ...mailbox, aliases: [] }, products: [PRODUCT, inactive], allowDefault: true, submit }, attachTo: document.body });
    expect(wrapper.find('[data-part="owner"]').exists()).toBe(false);
    await wrapper.get('[data-part="aliases"] textarea').setValue('ayuda@beta.example.com');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'mailbox.update', mailboxId: 'm1', aliases: ['ayuda@beta.example.com'], plusAddressing: false, mode: 'ACTIVE' });
    wrapper.unmount();
  });
});
