// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChangelogRelease } from '../../../utils/changelog';
import ChangelogAnnouncement from '../ChangelogAnnouncement.vue';

const RELEASE: ChangelogRelease = {
  version: '0.24.0',
  date: '2026-12-10',
  announce: true,
  changes: [
    { area: 'general', title: { es: 'Cambios recientes', en: 'Recent changes' }, text: { es: 'El número de versión los abre.', en: 'The version number opens them.' } },
    { area: 'desk', title: { es: 'Seguir contactos', en: 'Follow contacts' }, text: { es: 'La campana te avisa.', en: 'The bell tells you.' } },
  ],
};

const mountAnnouncement = (props: Record<string, unknown> = {}) => mount(ChangelogAnnouncement, { attachTo: document.body, props: { release: RELEASE, locale: 'es', ...props } as never });

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the announcement of a highlighted release', () => {
  it('opens with the changes of its version, in the language of the panel', () => {
    const wrapper = mountAnnouncement();
    const dialog = wrapper.get('dialog');
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    expect(dialog.get('h2').text()).toBe('Novedades de la versión 0.24.0');
    expect(wrapper.findAll('[data-part="change-title"]').map((title) => title.text())).toEqual(['Seguir contactos', 'Cambios recientes']);
    expect(wrapper.findAll('[data-part="change-text"]').map((text) => text.text())).toEqual(['La campana te avisa.', 'El número de versión los abre.']);
    expect(mountAnnouncement({ locale: 'en' }).findAll('[data-part="change-title"]').map((title) => title.text())).toContain('Follow contacts');
  });

  it('groups them by application, as the page does', () => {
    expect(mountAnnouncement().findAll('[data-part="area"] h3').map((name) => name.text())).toEqual(['Desk', 'General']);
  });

  it('is closed when there is no release to announce', () => {
    expect((mountAnnouncement({ release: null }).get('dialog').element as HTMLDialogElement).open).toBe(false);
  });

  it('closes with «Entendido», the cross or Escape', async () => {
    const wrapper = mountAnnouncement();
    await wrapper.get('[data-part="announcement-close"]').trigger('click');
    expect(wrapper.get('[data-part="announcement-close"]').text()).toBe('Entendido');
    await wrapper.get('[data-part="close"]').trigger('click');
    await wrapper.get('dialog').trigger('cancel');
    expect(wrapper.emitted('close')).toHaveLength(3);
    expect(wrapper.emitted('open-changelog')).toBeUndefined();
  });

  it('leads to every change with «Ver todos los cambios»', async () => {
    const wrapper = mountAnnouncement();
    const all = wrapper.get('[data-part="announcement-all"]');
    expect(all.text()).toBe('Ver todos los cambios');
    await all.trigger('click');
    expect(wrapper.emitted('open-changelog')).toHaveLength(1);
  });
});
