// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ChangelogRelease } from '../../../utils/changelog';
import ChangelogReleases from '../ChangelogReleases.vue';

const RELEASES: readonly ChangelogRelease[] = [
  {
    version: '0.22.0',
    date: '2026-12-04',
    changes: [
      { area: 'general', title: { es: 'Tema oscuro', en: 'Dark theme' }, text: { es: 'Se elige en tu perfil.', en: 'You choose it in your profile.' } },
      { area: 'shirase', title: { es: 'Página de estado', en: 'Status page' }, text: { es: 'Tus clientes la leen.', en: 'Your customers read it.' } },
      { area: 'desk', title: { es: 'Seguir contactos', en: 'Follow contacts' }, text: { es: 'La campana te avisa.', en: 'The bell tells you.' } },
      { area: 'dojo', title: { es: 'Cursos', en: 'Courses' }, text: { es: 'Con secciones.', en: 'With sections.' } },
      { area: 'desk', title: { es: 'Fecha de creación', en: 'Creation date' }, text: { es: 'El encabezado la muestra.', en: 'The header shows it.' } },
    ],
  },
  { version: '0.21.0', date: '2026-12-03', changes: [{ area: 'desk', title: { es: 'Tablas en correos', en: 'Tables in e-mails' }, text: { es: 'Se leen en columnas.', en: 'They read in columns.' } }] },
];

const mountReleases = (props: Record<string, unknown> = {}) => mount(ChangelogReleases, { props: { releases: RELEASES, locale: 'es', ...props } as never });

/** What a release shows, group by group: the name of each one and the titles under it. */
const groupsOf = (release: DOMWrapper<Element>) =>
  release.findAll('[data-part="area"]').map((area) => [area.get('h3').text(), area.findAll('[data-part="change-title"]').map((title) => title.text())]);

describe('the releases of «Cambios recientes»', () => {
  it('lists every release in the order given, each one under its version and the day it was released', () => {
    const releases = mountReleases().findAll('[data-part="release"]');
    expect(releases.map((release) => release.get('h2').text())).toEqual(['Versión 0.22.0', 'Versión 0.21.0']);
    const day = releases[0]!.get('time');
    expect(day.attributes('datetime')).toBe('2026-12-04');
    expect(day.text()).toBe('4 dic 2026');
  });

  it('groups the changes of a release: first what is of the whole panel, then each application in the order of the panel', () => {
    const [latest, earlier] = mountReleases().findAll('[data-part="release"]');
    expect(groupsOf(latest!)).toEqual([
      ['General', ['Tema oscuro']],
      ['Desk', ['Seguir contactos', 'Fecha de creación']],
      ['Dojo', ['Cursos']],
      ['Shirase', ['Página de estado']],
    ]);
    expect(groupsOf(earlier!)).toEqual([['Desk', ['Tablas en correos']]]);
  });

  it('says each change as a title and its sentence, in the language of the panel', () => {
    const deskOf = (props: Record<string, unknown> = {}) => mountReleases(props).findAll('[data-part="area"]').find((area) => area.get('h3').text() === 'Desk')!;
    const changes = deskOf().findAll('[data-part="change"]');
    expect(changes.map((change) => [change.get('[data-part="change-title"]').text(), change.get('[data-part="change-text"]').text()])).toEqual([
      ['Seguir contactos', 'La campana te avisa.'],
      ['Fecha de creación', 'El encabezado la muestra.'],
    ]);
    const english = deskOf({ locale: 'en' }).get('[data-part="change"]');
    expect(english.get('[data-part="change-title"]').text()).toBe('Follow contacts');
    expect(english.get('[data-part="change-text"]').text()).toBe('The bell tells you.');
  });

  it('marks the installed version, and only that one', () => {
    const marks = mountReleases({ installed: '0.21.0' }).findAll('[data-part="installed"]');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.text()).toBe('Versión instalada');
    expect(marks[0]!.element.closest('[data-part="release"]')?.getAttribute('data-version')).toBe('0.21.0');
  });

  it('marks none when the installed version is not a release of the list (a build of a commit) or is not known', () => {
    expect(mountReleases({ installed: 'abc1234' }).find('[data-part="installed"]').exists()).toBe(false);
    expect(mountReleases().find('[data-part="installed"]').exists()).toBe(false);
  });
});
