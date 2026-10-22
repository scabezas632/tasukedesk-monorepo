// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import AcknowledgementPanel from '../AcknowledgementPanel.vue';
import EscalationNoticePanel from '../EscalationNoticePanel.vue';

const Panel = EscalationNoticePanel;

const DEFAULT = 'Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro equipo de {{product.name}}.';
const ok: ConfigOutcome = { ok: true };

function make(settings: { enabled: boolean; template: string | null; defaultTemplate: string } = { enabled: false, template: null, defaultTemplate: DEFAULT }, submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve(ok))) {
  const wrapper = mount(EscalationNoticePanel, { props: { productId: 'p', productName: 'Acme', settings, submit }, attachTo: document.body });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
/** An off card shows its editor once its first use starts (decided 2026-10-20): the editor's tests start it first. */
async function started(...args: Parameters<typeof make>) {
  const made = make(...args);
  const start = made.wrapper.find('[data-part="esc-start"]');
  if (start.exists()) await start.trigger('click');
  return made;
}
const toggle = (wrapper: W) => wrapper.get('[data-part="esc-enabled"] input');
const template = (wrapper: W) => wrapper.get('[data-part="esc-template"] textarea');
const preview = (wrapper: W) => wrapper.get('[data-part="esc-preview"]');
const withName = (wrapper: W) => wrapper.get('[data-part="esc-preview-named"]');
const withoutName = (wrapper: W) => wrapper.get('[data-part="esc-preview-unnamed"]');

describe('the escalation notice editor of a product (ADR-0053 §3)', () => {
  it('starts off, lists every case in which it is not sent, and previews the sender and the subject as the customer will see them', async () => {
    const { wrapper } = await started();
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(false);
    const notSent = wrapper.get('[data-part="esc-not-sent"]');
    for (const reason of Object.values(es.config.escalationNotice.notSent)) expect(notSent.text()).toContain(reason);
    expect(notSent.findAll('li')).toHaveLength(9);
    expect(preview(wrapper).text()).toContain(es.config.replies.sample.team);
    expect(preview(wrapper).text()).toContain(`Re: ${es.config.escalationNotice.sample.subject}`);
    wrapper.unmount();
  });

  it('offers the default text and previews it both with a first name and without one', async () => {
    const { wrapper } = await started();
    await wrapper.get('[data-part="esc-use-default"]').trigger('click');
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe(DEFAULT);
    expect(withName(wrapper).text()).toContain(es.config.escalationNotice.previewWithName.replace('{name}', es.config.escalationNotice.sample.firstName));
    expect(withName(wrapper).text()).toContain(`Hola ${es.config.escalationNotice.sample.firstName}: tu consulta ${es.config.replies.sample.ticket}`);
    expect(withName(wrapper).text()).toContain('otro equipo de Acme');
    expect(withoutName(wrapper).text()).toContain(es.config.escalationNotice.previewWithoutName);
    expect(withoutName(wrapper).text()).toContain(`Hola : tu consulta ${es.config.replies.sample.ticket}`);
    wrapper.unmount();
  });

  it('inserts the first name from the picker where the cursor is, without typing the braces', async () => {
    const { wrapper } = await started();
    await template(wrapper).setValue('Hola  gracias');
    const area = template(wrapper).element as HTMLTextAreaElement;
    area.setSelectionRange(5, 5);
    const picker = wrapper.get('[data-part="esc-field-contact.firstName"]');
    expect(picker.text()).toBe(es.config.escalationNotice.field.contactFirstName);
    await picker.trigger('click');
    expect(area.value).toBe('Hola {{contact.firstName}} gracias');
    expect(withName(wrapper).text()).toContain(`Hola ${es.config.escalationNotice.sample.firstName} gracias`);
    expect(wrapper.find('[data-part="esc-field-ticket.subject"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('names the subject as a field the API would refuse and does not save', async () => {
    const { wrapper, submit } = await started();
    await template(wrapper).setValue('Sobre {{ticket.subject}}');
    expect(wrapper.text()).toContain(es.config.escalationNotice.templateUnknown.replace('{fields}', 'ticket.subject'));
    expect(wrapper.get('[data-part="esc-save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('measures the text as the API does, with no maxlength on the field', async () => {
    const { wrapper } = await started();
    expect(template(wrapper).attributes('maxlength')).toBeUndefined();
    await template(wrapper).setValue('\u{1F600}'.repeat(2000));
    expect(wrapper.get('[data-part="esc-save"]').attributes('disabled')).toBeUndefined();
    await template(wrapper).setValue('é'.repeat(2001));
    expect(wrapper.text()).toContain(es.config.escalationNotice.templateTooLong.replace('{max}', '2000'));
    expect(wrapper.get('[data-part="esc-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('cannot be turned on without a text', async () => {
    const { wrapper, submit } = await started();
    await template(wrapper).setValue(''); // the first use starts from the default text
    await toggle(wrapper).setValue(true);
    expect(wrapper.text()).toContain(es.config.escalationNotice.templateRequired);
    await wrapper.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('saves the switch and the trimmed text', async () => {
    const { wrapper, submit } = await started();
    await toggle(wrapper).setValue(true);
    await template(wrapper).setValue('  Ticket {{ticket.number}}  ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'escalationNotice.configure', productId: 'p', enabled: true, template: 'Ticket {{ticket.number}}' });
    wrapper.unmount();
  });

  it('saves an empty text as none while it is off', async () => {
    const { wrapper, submit } = await started({ enabled: false, template: 'x', defaultTemplate: DEFAULT });
    await template(wrapper).setValue('   ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'escalationNotice.configure', productId: 'p', enabled: false, template: null });
    wrapper.unmount();
  });

  it('shows what is configured', async () => {
    const { wrapper } = await started({ enabled: true, template: 'Ticket {{ticket.number}}', defaultTemplate: DEFAULT });
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(true);
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe('Ticket {{ticket.number}}');
    wrapper.unmount();
  });
});

// DESIGN.md, Target layout: a summary card with its title, one purpose line, its state tag at the head's trailing edge and its own action in the foot.
describe('the card of the escalationNotice on the replies screen', () => {
  it('is a raised card headed by its title and purpose, with its saved state in a tag and its save in the foot', async () => {
    const { wrapper } = await started();
    const card = wrapper.get('section.cfg-card');
    expect(card.get('h2').text()).toBe(es.config.escalationNotice.title);
    expect(card.get('[data-part="card-purpose"]').text()).toBe(es.config.escalationNotice.description);
    expect(card.get('header [data-part="state-tag"]').attributes('data-state')).toBe('off');
    expect(card.find('.cfg-card__foot [data-part="esc-save"]').exists()).toBe(true);
    wrapper.unmount();
    const on = make({ enabled: true, template: 'Hola', defaultTemplate: DEFAULT }).wrapper;
    expect(on.get('[data-part="state-tag"]').attributes('data-state')).toBe('on');
    on.unmount();
  });

  // Decided 2026-10-20: an off card shows only Tasu, its purpose and the button; the editor appears once the first use starts, prefilled with the default text.
  it('hides the editor while it is off until its first use starts, then shows it with the default text, still off until saved', async () => {
    const { wrapper, submit } = make();
    expect(wrapper.find('form').exists()).toBe(false);
    const firstUse = wrapper.get('[data-part="first-use"]');
    expect(firstUse.findAll('button').map((button) => button.text())).toEqual([es.config.escalationNotice.firstUse.action]);
    await firstUse.get('button').trigger('click');
    expect(wrapper.find('[data-part="first-use"]').exists()).toBe(false);
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe(DEFAULT);
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
    const on = make({ enabled: true, template: 'Hola', defaultTemplate: DEFAULT }).wrapper;
    expect(on.find('[data-part="first-use"]').exists()).toBe(false);
    expect(on.find('form').exists()).toBe(true);
    on.unmount();
  });

  it('brings Tasu at work into the first use, as every card that is off does: the same state wears the same art', () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="first-use"] [data-part="tasu"]').classes()).toContain('tasu--at-work');
    wrapper.unmount();
    expect(Object.keys((Panel as { props?: Record<string, unknown> }).props ?? {})).not.toContain('tasu');
  });

  // The replies screen shows the acknowledgement and then this card; both off, each shows Tasu, so the art says the state and never which card came first.
  it('shows Tasu on both off cards of the replies screen, the acknowledgement and this one', () => {
    const settings = { enabled: false, template: null, defaultTemplate: DEFAULT };
    const submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve(ok));
    const screen = defineComponent({
      render: () => [
        h(AcknowledgementPanel, { productId: 'p', productName: 'Acme', settings, submit }),
        h(EscalationNoticePanel, { productId: 'p', productName: 'Acme', settings, submit }),
      ],
    });
    const wrapper = mount(screen, { attachTo: document.body });
    const cards = wrapper.findAll('section.cfg-card');
    expect(cards.map((card) => card.get('h2').text())).toEqual([es.config.acknowledgement.title, es.config.escalationNotice.title]);
    expect(cards.map((card) => card.findAll('[data-part="first-use"] [data-part="tasu"]').length)).toEqual([1, 1]);
    expect(cards.every((card) => card.get('[data-part="tasu"]').classes().includes('tasu--at-work'))).toBe(true);
    wrapper.unmount();
  });
});
