// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import EscalationNoticePanel from '../EscalationNoticePanel.vue';

const Panel = EscalationNoticePanel;

const DEFAULT = 'Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro equipo de {{product.name}}.';
const ok: ConfigOutcome = { ok: true };

function make(settings: { enabled: boolean; template: string | null; defaultTemplate: string } = { enabled: false, template: null, defaultTemplate: DEFAULT }, submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve(ok))) {
  const wrapper = mount(EscalationNoticePanel, { props: { productId: 'p', productName: 'Acme', settings, submit }, attachTo: document.body });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
const toggle = (wrapper: W) => wrapper.get('[data-part="esc-enabled"] input');
const template = (wrapper: W) => wrapper.get('[data-part="esc-template"] textarea');
const preview = (wrapper: W) => wrapper.get('[data-part="esc-preview"]');
const withName = (wrapper: W) => wrapper.get('[data-part="esc-preview-named"]');
const withoutName = (wrapper: W) => wrapper.get('[data-part="esc-preview-unnamed"]');

describe('the escalation notice editor of a product (ADR-0053 §3)', () => {
  it('starts off, lists every case in which it is not sent, and previews the sender and the subject as the customer will see them', () => {
    const { wrapper } = make();
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(false);
    const notSent = wrapper.get('[data-part="esc-not-sent"]');
    for (const reason of Object.values(es.config.escalationNotice.notSent)) expect(notSent.text()).toContain(reason);
    expect(notSent.findAll('li')).toHaveLength(9);
    expect(preview(wrapper).text()).toContain(es.config.replies.sample.team);
    expect(preview(wrapper).text()).toContain(`Re: ${es.config.escalationNotice.sample.subject}`);
    wrapper.unmount();
  });

  it('offers the default text and previews it both with a first name and without one', async () => {
    const { wrapper } = make();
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
    const { wrapper } = make();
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
    const { wrapper, submit } = make();
    await template(wrapper).setValue('Sobre {{ticket.subject}}');
    expect(wrapper.text()).toContain(es.config.escalationNotice.templateUnknown.replace('{fields}', 'ticket.subject'));
    expect(wrapper.get('[data-part="esc-save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('measures the text as the API does, with no maxlength on the field', async () => {
    const { wrapper } = make();
    expect(template(wrapper).attributes('maxlength')).toBeUndefined();
    await template(wrapper).setValue('\u{1F600}'.repeat(2000));
    expect(wrapper.get('[data-part="esc-save"]').attributes('disabled')).toBeUndefined();
    await template(wrapper).setValue('é'.repeat(2001));
    expect(wrapper.text()).toContain(es.config.escalationNotice.templateTooLong.replace('{max}', '2000'));
    expect(wrapper.get('[data-part="esc-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('cannot be turned on without a text', async () => {
    const { wrapper, submit } = make();
    await toggle(wrapper).setValue(true);
    expect(wrapper.text()).toContain(es.config.escalationNotice.templateRequired);
    await wrapper.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('saves the switch and the trimmed text', async () => {
    const { wrapper, submit } = make();
    await toggle(wrapper).setValue(true);
    await template(wrapper).setValue('  Ticket {{ticket.number}}  ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'escalationNotice.configure', productId: 'p', enabled: true, template: 'Ticket {{ticket.number}}' });
    wrapper.unmount();
  });

  it('saves an empty text as none while it is off', async () => {
    const { wrapper, submit } = make({ enabled: false, template: 'x', defaultTemplate: DEFAULT });
    await template(wrapper).setValue('   ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'escalationNotice.configure', productId: 'p', enabled: false, template: null });
    wrapper.unmount();
  });

  it('shows what is configured', () => {
    const { wrapper } = make({ enabled: true, template: 'Ticket {{ticket.number}}', defaultTemplate: DEFAULT });
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(true);
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe('Ticket {{ticket.number}}');
    wrapper.unmount();
  });
});

// DESIGN.md, Target layout: a summary card with its title, one purpose line, its state tag at the head's trailing edge and its own action in the foot.
describe('the card of the escalationNotice on the replies screen', () => {
  it('is a raised card headed by its title and purpose, with its saved state in a tag', () => {
    const { wrapper } = make();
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

  it('shows the first use while it is off: a sentence and the action that sets it up from the default text', async () => {
    const { wrapper } = make();
    const firstUse = wrapper.get('[data-part="first-use"]');
    expect(firstUse.text()).toContain(es.config.escalationNotice.firstUse.text);
    await firstUse.get('button').trigger('click');
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(true);
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe(DEFAULT);
    wrapper.unmount();
    const on = make({ enabled: true, template: 'Hola', defaultTemplate: DEFAULT }).wrapper;
    expect(on.find('[data-part="first-use"]').exists()).toBe(false);
    on.unmount();
  });

  it('brings Tasu at work into the first use, unless the screen already shows Tasu elsewhere', () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="first-use"] [data-part="tasu"]').classes()).toContain('tasu--at-work');
    wrapper.unmount();
    const quiet = mount(Panel, { props: { productId: 'p', productName: 'Acme', settings: { enabled: false, template: null, defaultTemplate: DEFAULT }, submit: vi.fn(), tasu: false } });
    expect(quiet.find('[data-part="tasu"]').exists()).toBe(false);
  });
});

