// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../i18n/locales/es.json';
import RedirectPage from '../redirect.vue';

/** ADR-0108 §1 outside Nuxt: the page every link of a ticket to another site opens, which shows where it leads and never goes there on its own. */
const copy = es.redirect;
let query: Record<string, unknown>;
let heads: unknown[];

beforeEach(() => {
  query = {};
  heads = [];
  Object.assign(globalThis, { definePageMeta: () => undefined, useHead: (input: unknown) => heads.push(input), useRoute: () => ({ query }) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function open(url?: unknown) {
  if (url !== undefined) query = { url };
  const wrapper = mount(RedirectPage, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const go = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.findAll('a').find((link) => link.text() === copy.go);

describe('an address of another site', () => {
  it('says the agent is leaving Tasuke Desk and shows the whole address, with its host highlighted', async () => {
    const wrapper = await open('https://evil.example@pagos.example.com:8443/login?next=%2Fcuenta#x');
    expect(wrapper.get('h1').text()).toBe(copy.title);
    expect(wrapper.get('[data-part="redirect-address"]').text()).toBe('https://evil.example@pagos.example.com:8443/login?next=%2Fcuenta#x');
    expect(wrapper.get('[data-part="redirect-address"] mark').text()).toBe('pagos.example.com');
    expect(wrapper.get('[data-part="redirect-host"]').text()).toBe('pagos.example.com');
    expect(wrapper.find('[data-part="redirect-invalid"]').exists()).toBe(false);
  });

  it('offers «Ir a la página» as a link to that address that sends no referrer, and «Cerrar»', async () => {
    const wrapper = await open('https://example.com/guia');
    expect(go(wrapper)?.attributes()).toMatchObject({ href: 'https://example.com/guia', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' });
    expect(wrapper.findAll('button').map((button) => button.text())).toEqual([copy.close]);
  });

  it('shows an internationalized host in its own letters and in its ASCII form, with a warning to compare them', async () => {
    const wrapper = await open('https://xn--bcher-kva.example/libro');
    expect(wrapper.get('[data-part="redirect-host"]').text()).toBe('bücher.example');
    expect(wrapper.get('[data-part="redirect-ascii-host"]').text()).toBe('xn--bcher-kva.example');
    expect(wrapper.get('[data-part="redirect-idn"]').text()).toContain(copy.idn);
    expect(wrapper.get('[data-part="redirect-address"]').text()).toBe('https://xn--bcher-kva.example/libro');
  });

  it('shows no ASCII form nor its warning for a host that is ASCII already', async () => {
    const wrapper = await open('https://example.com/');
    expect(wrapper.find('[data-part="redirect-ascii-host"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="redirect-idn"]').exists()).toBe(false);
  });

  it('never goes there on its own: no timer, no refresh, no navigation until the click', async () => {
    vi.useFakeTimers();
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => undefined);
    const before = window.location.href;
    await open('https://example.com/guia');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect([assign.mock.calls.length, replace.mock.calls.length, window.location.href]).toEqual([0, 0, before]);
    expect(document.querySelector('meta[http-equiv="refresh"]')).toBeNull();
    expect(JSON.stringify(heads)).not.toMatch(/refresh/i);
  });

  it('asks the browser to send no referrer and to keep the page out of search engines, and keeps the address out of the title', async () => {
    await open('https://example.com/secreto?token=abc');
    const head = JSON.stringify(heads);
    expect(head).toContain('"name":"referrer","content":"no-referrer"');
    expect(head).toContain('"name":"robots","content":"noindex"');
    expect(head).not.toContain('example.com');
  });
});

describe('«Cerrar»', () => {
  it('closes the tab', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    vi.spyOn(window, 'closed', 'get').mockReturnValue(true);
    const wrapper = await open('https://example.com/');
    await wrapper.get('button').trigger('click');
    expect(close).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-part="redirect-close-refused"]').exists()).toBe(false);
  });

  it('says how to close the tab when the browser refuses', async () => {
    vi.spyOn(window, 'close').mockImplementation(() => undefined);
    vi.spyOn(window, 'closed', 'get').mockReturnValue(false);
    const wrapper = await open('nada');
    await wrapper.get('button').trigger('click');
    expect(wrapper.get('[data-part="redirect-close-refused"]').text()).toBe(copy.closeRefused);
  });
});

describe('an address the page does not open', () => {
  it.each([
    ['another scheme', 'javascript:alert(1)'],
    ['mailto', 'mailto:ana@example.com'],
    ['a path', '/inbox'],
    ['words', 'no es una dirección'],
    ['two addresses', ['https://example.com', 'https://evil.example']],
  ])('warns and offers no way to go for %s', async (_, url) => {
    const wrapper = await open(url);
    expect(wrapper.get('h1').text()).toBe(copy.invalid.title);
    expect(wrapper.get('[data-part="redirect-invalid"]').text()).toContain(copy.invalid.text);
    expect(go(wrapper)).toBeUndefined();
    expect(wrapper.find('a[href]').exists()).toBe(false);
    expect(wrapper.find('[data-part="redirect-address"]').exists()).toBe(false);
    expect(wrapper.findAll('button').map((button) => button.text())).toEqual([copy.close]);
  });

  it('warns when there is no address at all', async () => {
    const wrapper = await open();
    expect(wrapper.find('[data-part="redirect-invalid"]').exists()).toBe(true);
    expect(go(wrapper)).toBeUndefined();
  });
});
