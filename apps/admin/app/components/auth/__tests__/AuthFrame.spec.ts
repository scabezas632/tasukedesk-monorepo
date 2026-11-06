// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { setLocale } from '../../../test-support/setup';
import AuthFrame from '../AuthFrame.vue';

const THURSDAY = new Date(2026, 10, 5, 9, 30).getTime();

afterEach(() => {
  setLocale('es');
  vi.restoreAllMocks();
});

describe('the «Agenda abierta» frame of the screens before sign-in', () => {
  it('puts the page in a main landmark, under its title, with the notice between them', () => {
    const wrapper = mount(AuthFrame, {
      props: { title: 'Iniciar sesión', pose: 'hello', now: THURSDAY },
      slots: { notice: '<p data-part="the-notice">Aviso</p>', default: '<p data-part="the-page">Contenido</p>' },
    });
    const main = wrapper.get('main');
    const order = [...main.element.querySelectorAll('h1, [data-part="the-notice"], [data-part="the-page"]')].map((node) => node.tagName === 'H1' ? 'title' : (node as HTMLElement).dataset['part']);
    expect(order).toEqual(['title', 'the-notice', 'the-page']);
    expect(main.get('h1').text()).toBe('Iniciar sesión');
  });

  it('writes the kicker above the title when the page gives one, and nothing otherwise', () => {
    const withKicker = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', now: THURSDAY }, slots: { kicker: 'Buenos días' } });
    expect(withKicker.get('[data-part="kicker"]').text()).toBe('Buenos días');
    expect(withKicker.get('[data-part="kicker"]').element.nextElementSibling?.tagName).toBe('H1');
    expect(mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', now: THURSDAY } }).find('[data-part="kicker"]').exists()).toBe(false);
  });

  it('carries the mark, today in the planner face and Tasu in the pose the page names on its cover', () => {
    const wrapper = mount(AuthFrame, { props: { title: 'Configurar Tasuke', pose: 'at-work', now: THURSDAY } });
    const cover = wrapper.get('[data-part="cover"]');
    expect(cover.findAll('img[alt="Tasuke Desk"]')).toHaveLength(1);
    expect(cover.get('img[alt="Tasuke Desk"]').attributes('src')).toBe('/brand/logo-mark-on-dark.webp');
    expect(cover.get('time').attributes('datetime')).toBe('2026-11-05');
    expect(cover.get('[data-part="date-long"]').text()).toBe('5 noviembre · jueves');
    expect(cover.get('[data-part="date-short"]').text()).toBe('5 nov jueves');
    expect(cover.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-at-work.webp');
    expect(cover.get('[data-part="tasu"]').attributes('alt')).toBe('');
  });

  it('lets Tasu greet in words whenever it waves, and keeps it silent in any other pose', () => {
    expect(mount(AuthFrame, { props: { title: 'Ingresa a tu organización', pose: 'hello', now: THURSDAY } }).get('[data-part="tasu"]').attributes('alt')).toBe(es.auth.login.hello);
    for (const pose of ['fixing', 'searching', 'resting', 'at-work'] as const) {
      expect(mount(AuthFrame, { props: { title: 'x', pose, now: THURSDAY } }).get('[data-part="tasu"]').attributes('alt'), pose).toBe('');
    }
  });

  it('lets Tasu say what the page gives it in a speech bubble on the cover, and leaves Tasu without alt so the words are read once', () => {
    const wrapper = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', speech: 'Arrancamos', now: THURSDAY } });
    const cover = wrapper.get('[data-part="cover"]');
    expect(cover.get('[data-part="speech"]').text()).toBe('Arrancamos');
    expect(cover.get('[data-part="tasu"]').attributes('alt')).toBe('');
    expect(wrapper.get('main').find('[data-part="speech"]').exists(), 'never on the paper page').toBe(false);
  });

  it('draws no bubble when the page gives Tasu nothing to say', () => {
    for (const pose of ['hello', 'fixing', 'resting'] as const) {
      expect(mount(AuthFrame, { props: { title: 'x', pose, now: THURSDAY } }).find('[data-part="speech"]').exists(), pose).toBe(false);
    }
  });

  it('treats an empty phrase as nothing to say: no bubble, and Tasu keeps its greeting in words', () => {
    const wrapper = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', speech: '', now: THURSDAY } });
    expect(wrapper.find('[data-part="speech"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).not.toBe('');
  });

  it('lets Tasu speak when the page gives it words', () => {
    const wrapper = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', tasuAlt: 'Tasu te saluda.', now: THURSDAY } });
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe('Tasu te saluda.');
  });

  it('dates the cover in the language of the panel', () => {
    setLocale('en');
    const wrapper = mount(AuthFrame, { props: { title: 'Sign in', pose: 'hello', now: THURSDAY } });
    expect(wrapper.get('[data-part="date-long"]').text()).toBe('5 November · Thursday');
  });

  it('offers the theme on every screen before sign-in, and passes the choice to the preference', async () => {
    const wrapper = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', now: THURSDAY } });
    const select = wrapper.get('[data-part="theme"] select');
    await select.setValue('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    await select.setValue('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('lies in a page of the catalog without a landmark, a first heading or a theme of its own when embedded', () => {
    const wrapper = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', embedded: true, now: THURSDAY }, slots: { default: '<p>Contenido</p>' } });
    expect(wrapper.find('main').exists()).toBe(false);
    expect(wrapper.find('h1').exists()).toBe(false);
    expect(wrapper.find('[data-part="theme"]').exists()).toBe(false);
    expect(wrapper.get('.auth-frame__title').text()).toBe('Iniciar sesión');
    expect(wrapper.classes()).toContain('auth-frame--embedded');
  });

  it('still shows the page, with a cover without a date, when the date cannot be built', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue([{ type: 'year', value: '2026' }, { type: 'month', value: '11' }]); // the engine leaves out the day
    const wrapper = mount(AuthFrame, { props: { title: 'Iniciar sesión', pose: 'hello', now: THURSDAY }, slots: { default: '<p data-part="the-page">Contenido</p>' } });
    expect(wrapper.get('[data-part="the-page"]').text()).toBe('Contenido');
    expect(wrapper.get('h1').text()).toBe('Iniciar sesión');
    expect(wrapper.get('[data-part="cover"]').find('time').exists()).toBe(false);
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-hello.webp');
  });
});
