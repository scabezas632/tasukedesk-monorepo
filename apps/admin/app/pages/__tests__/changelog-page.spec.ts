// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { forgetChangelogNotice } from '../../composables/useChangelogNotice';
import { setLocale } from '../../test-support/setup';
import ChangelogPage from '../changelog.vue';

vi.mock('../../changelog/releases', () => ({
  RELEASES: [
    { version: '0.22.0', date: '2026-12-04', changes: [{ area: 'desk', title: { es: 'Seguir contactos', en: 'Follow contacts' }, text: { es: 'La campana te avisa.', en: 'The bell tells you.' } }] },
    { version: '0.21.0', date: '2026-12-03', changes: [{ area: 'desk', title: { es: 'Tablas en correos', en: 'Tables in e-mails' }, text: { es: 'Se leen en columnas.', en: 'They read in columns.' } }] },
  ],
}));

/** «Cambios recientes» outside Nuxt: what it shows and what it asks of the BFF (only the installed version, the request the rail already makes). */
let installed: { version: string } | undefined;
let fetches: Array<{ url: string; key: string | undefined }>;
let title: (() => string) | undefined;
let agent: ReturnType<typeof ref<{ id: string } | undefined>>;

beforeEach(() => {
  installed = { version: '0.22.0' };
  fetches = [];
  title = undefined;
  agent = ref({ id: 'a1' });
  Object.assign(globalThis, {
    useWorkspace: () => ({ agent }),
    useApi: () => vi.fn(),
    useHead: (input: { title: () => string }) => {
      title = input.title;
    },
    useFetch: (url: string, options: { key?: string }) => {
      fetches.push({ url, key: options.key });
      return { data: ref(installed) };
    },
  });
});
afterEach(() => {
  setLocale('es');
  localStorage.clear();
  forgetChangelogNotice();
  document.body.innerHTML = '';
});

const mountPage = async () => {
  const wrapper = mount(ChangelogPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
};

describe('the changelog page («Cambios recientes»)', () => {
  it('shows every release, newest first, under its title, which also names the browser tab', async () => {
    const wrapper = await mountPage();
    expect(wrapper.get('h1').text()).toBe('Cambios recientes');
    expect(title?.()).toBe('Cambios recientes');
    expect(wrapper.findAll('[data-part="release"] h2').map((heading) => heading.text())).toEqual(['Versión 0.22.0', 'Versión 0.21.0']);
    expect(wrapper.findAll('[data-part="change-title"]').map((change) => change.text())).toEqual(['Seguir contactos', 'Tablas en correos']);
  });

  it('marks the installed version, read from the same request as the rail', async () => {
    const wrapper = await mountPage();
    expect(fetches).toEqual([{ url: '/api/version', key: 'panel-version' }]);
    expect(wrapper.get('[data-part="installed"]').element.closest('[data-part="release"]')?.getAttribute('data-version')).toBe('0.22.0');
  });

  it('still lists the releases when the installed version cannot be read', async () => {
    installed = undefined;
    const wrapper = await mountPage();
    expect(wrapper.findAll('[data-part="release"]')).toHaveLength(2);
    expect(wrapper.find('[data-part="installed"]').exists()).toBe(false);
  });

  it('reads in English for an agent whose panel is in English', async () => {
    setLocale('en');
    const wrapper = await mountPage();
    expect(wrapper.get('h1').text()).toBe('Recent changes');
    expect(wrapper.findAll('[data-part="change-title"]').map((change) => change.text())).toEqual(['Follow contacts', 'Tables in e-mails']);
  });

  it('sees every release for the agent, so «Nuevo» leaves the version in the rail', async () => {
    await mountPage();
    expect(localStorage.getItem('tasuke.changelog.seen.a1')).toBe('0.22.0');
  });

  it('sees them once the agent is known, when the page opens before', async () => {
    agent.value = undefined;
    await mountPage();
    expect(localStorage.getItem('tasuke.changelog.seen.a1')).toBeNull();
    agent.value = { id: 'a1' };
    await flushPromises();
    expect(localStorage.getItem('tasuke.changelog.seen.a1')).toBe('0.22.0');
  });
});
