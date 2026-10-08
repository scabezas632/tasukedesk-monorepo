// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import TicketHeader from '../TicketHeader.vue';
import { NOW, lookup, ticket } from './fixtures';

const header = (overrides: Record<string, unknown> = {}, props: Record<string, unknown> = {}) =>
  mount(TicketHeader, { props: { ticket: ticket(overrides as never), lookup, now: NOW, canEdit: true, saving: false, ...props } });

describe('the header of a ticket', () => {
  it('carries the triage band as its leading edge', () => {
    const wrapper = header();
    expect(wrapper.get('[data-part="code"]').text()).toBe('ALTA');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('1h');
  });

  it('shows the number, the subject and who and what it is about, by name', () => {
    const wrapper = header();
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('h2').text()).toBe('No puedo entrar al panel');
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer · Acme');
    expect(wrapper.get('[data-part="topic"]').text()).toBe('Acceso');
    expect(wrapper.get('[data-part="team"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Ada Agent');
    expect(wrapper.get('[data-part="status"]').text()).toBe('Nuevo');
  });

  it('adds the category to a status that is not called like it', () => {
    expect(header({ statusId: 's-prog', statusCategory: 'OPEN' }).get('[data-part="status"]').text()).toBe('En progreso · Abierto');
  });

  it('puts the start of the first message in the place of a subject that is not there', () => {
    expect(header({ subject: null }).get('h2').text()).toBe('Hola, desde ayer no puedo iniciar sesión');
  });

  it('says who has it, or that nobody does', () => {
    expect(header({ assigneeId: null }).get('[data-part="assignee"]').text()).toBe('Sin asignar');
  });

  it('shows the discard stamp when the ticket is discarded', () => {
    const wrapper = header({ discard: { reason: 'AUTOMATED', discardedAt: '2026-10-01T09:00:00.000Z' } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
  });
});

describe('editing the subject', () => {
  it('is offered only to those who can edit', () => {
    expect(header().find('[data-part="edit-subject"]').exists()).toBe(true);
    expect(header({}, { canEdit: false }).find('[data-part="edit-subject"]').exists()).toBe(false);
  });

  it('opens a field with the current subject and saves what is typed, on Enter or the button', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    const input = wrapper.get('input');
    expect((input.element as HTMLInputElement).value).toBe('No puedo entrar al panel');
    await input.setValue('  Error al iniciar sesión ');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toEqual([['Error al iniciar sesión']]);
  });

  it('clears the subject when it is saved empty, so the start of the message shows again', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('   ');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toEqual([[null]]);
  });

  it('leaves the subject alone on Escape and on Cancel', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('otra cosa');
    await wrapper.get('input').trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('change-subject')).toBeUndefined();
    expect(wrapper.find('input').exists()).toBe(false);
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('[data-part="cancel-subject"]').trigger('click');
    expect(wrapper.find('input').exists()).toBe(false);
  });

  it('does not send a subject that has not changed', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toBeUndefined();
  });

  it('keeps to the 200 characters the API takes', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    expect(wrapper.get('input').attributes('maxlength')).toBe('200');
  });
});
