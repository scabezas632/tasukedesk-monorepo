// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import es from '../../i18n/locales/es.json';
import ErrorPage from '../error.vue';

// The panel's error page (proposal 1) outside Nuxt: the session is the client's own copy (`useUserSession`), and every way out goes through `clearError`.

let clearError: ReturnType<typeof vi.fn>;
let titles: string[];

function session(loggedIn: boolean | 'throws'): void {
  Object.assign(globalThis, {
    useUserSession: () => {
      if (loggedIn === 'throws') throw new Error('no Nuxt app');
      return { loggedIn: computed(() => loggedIn) };
    },
  });
}

beforeEach(() => {
  clearError = vi.fn(() => Promise.resolve());
  titles = [];
  Object.assign(globalThis, { clearError, useHead: (head: { title: () => string }) => void titles.push(head.title()) });
  session(true);
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const open = (error: unknown) => mount(ErrorPage, { props: { error }, attachTo: document.body });
const NOT_FOUND = { status: 404, statusText: 'Page not found: /tickts/IBU-12', data: { path: '/tickts/IBU-12' } };
const FAILED = { status: 500, statusText: 'Mongo replica set db-7 refused', message: 'TypeError at TicketPane.vue:42', data: { detail: 'internal problem detail' } };

describe('the error page of the panel', () => {
  it('says a page was not found on the sign-in frame, with its status and path, and Tasu searching', () => {
    const wrapper = open(NOT_FOUND);
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.notFound.title);
    expect(wrapper.get('[data-part="error-text"]').text()).toBe(es.errorPage.notFound.text);
    expect(wrapper.get('[data-part="error-code"]').text()).toBe('Error 404 · /tickts/IBU-12');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-searching.webp');
    expect(titles).toEqual([es.errorPage.notFound.title]);
  });

  it('offers no retry for a missing page, only the way to the inbox for a signed-in agent, through clearError', async () => {
    const wrapper = open(NOT_FOUND);
    const buttons = wrapper.findAll('button').filter((button) => !button.element.closest('.auth-frame__theme'));
    expect(buttons.map((button) => button.text())).toEqual([es.errorPage.toInbox]);
    await buttons[0]!.trigger('click');
    expect(clearError).toHaveBeenCalledWith({ redirect: '/inbox' });
  });

  it('says any other failure with its status only, Tasu fixing, and a retry that clears the error and shows the page again from the start', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    const wrapper = open(FAILED);
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.failed.title);
    expect(wrapper.get('[data-part="error-text"]').text()).toBe(es.errorPage.failed.text);
    expect(wrapper.get('[data-part="error-code"]').text()).toBe('Error 500');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-fixing.webp');
    await wrapper.get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(clearError).toHaveBeenCalledWith();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('never shows the status text, the message, a stack or a problem detail', () => {
    const text = open(FAILED).text();
    for (const secret of ['db-7', 'TicketPane', 'internal problem detail']) expect(text).not.toContain(secret);
    expect(open(NOT_FOUND).text()).not.toContain('Page not found');
  });

  it('leads anybody without a session to the sign-in instead of the inbox', async () => {
    session(false);
    const wrapper = open(FAILED);
    await wrapper.get('[data-part="exit"]').trigger('click');
    expect(wrapper.get('[data-part="exit"]').text()).toBe(es.errorPage.toLogin);
    expect(clearError).toHaveBeenCalledWith({ redirect: '/login' });
  });

  it('still renders, leading to the sign-in, when the session cannot even be read', async () => {
    session('throws');
    const wrapper = open(NOT_FOUND);
    await flushPromises();
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.notFound.title);
    expect(wrapper.get('[data-part="exit"]').text()).toBe(es.errorPage.toLogin);
  });
});
