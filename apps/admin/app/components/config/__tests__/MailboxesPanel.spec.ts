// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { Mailbox } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { MailboxProduct } from '../../../utils/mailboxes';
import MailboxDialog from '../MailboxDialog.vue';
import MailboxesPanel from '../MailboxesPanel.vue';

const ACTIVE: MailboxProduct = { id: '00000000-0000-7000-8000-0000000000a1', name: 'Acme', prefix: 'ACM', active: true };
const INACTIVE: MailboxProduct = { id: '00000000-0000-7000-8000-0000000000a2', name: 'Beta', prefix: 'BET', active: false };
const MAILBOX: Mailbox = { id: 'm1', address: 'soporte@beta.example.com', aliases: [], productId: INACTIVE.id, isDefault: false, plusAddressing: false, mode: 'ACTIVE', status: 'CONNECTED', connectedAt: null, disconnectedAt: null, disconnectReason: null, lastSyncAt: null };

function make() {
  const submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve({ ok: true }));
  const wrapper = mount(MailboxesPanel, {
    props: { mailboxes: [MAILBOX], products: [ACTIVE, INACTIVE], allowDefault: true, canRegister: true, submit, connect: () => Promise.resolve(undefined) },
    attachTo: document.body,
  });
  return { wrapper, submit };
}
const offered = (wrapper: ReturnType<typeof make>['wrapper']) => (wrapper.getComponent(MailboxDialog).props('products') as readonly MailboxProduct[]).map((product) => product.id);

/** ADR-0115 §4: an inactive product is not offered for a new mailbox, but a mailbox it already has keeps it when edited. */
describe('the products the mailbox dialog offers', () => {
  it('offers only active products when registering a new mailbox', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="register"]').trigger('click');
    expect(offered(wrapper)).toEqual([ACTIVE.id]);
    wrapper.unmount();
  });

  it('keeps the inactive product of the mailbox being edited among the options', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="edit"]').trigger('click');
    expect(offered(wrapper)).toEqual([ACTIVE.id, INACTIVE.id]);
    wrapper.unmount();
  });

  it('drops the inactive product again when a new mailbox is registered after an edit', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="edit"]').trigger('click');
    await wrapper.get('[data-part="register"]').trigger('click');
    expect(offered(wrapper)).toEqual([ACTIVE.id]);
    wrapper.unmount();
  });
});
