// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ConsentPage from '../consent.vue';

/**
 * ADR-0103 §2 steps 4-5: a decision the BFF could not get through. When the BFF says it may pass (`retryable`: the API unreachable, a fault of its own, its brake),
 * it kept the CSRF token, so the page stays, says so in words and offers its choices again. Anything else is still the one error page (§8).
 */
const T = 'tXn0aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-AB';
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback?code=c0de&state=st';
const consent = { status: 'AWAITING_CONSENT', clientName: 'Claude', redirectHost: 'claude.ai', organizationName: 'Acme', agentName: 'Ana Pérez', scopes: ['mcp:tickets'], expiresAt: '2026-11-08T12:10:00.000Z' };
const refusal = (data: Record<string, unknown>) => Object.assign(new Error('refused'), { data: { data: { code: 'MCP_AUTHORIZATION_FAILED', reference: 'ABCD2345', ...data } } });

let failures: Error[];
let api: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;
let navigate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  failures = [];
  api = vi.fn((url: string) => {
    if (url === `/api/oauth/transactions/${T}`) return Promise.resolve(consent);
    const failure = failures.shift();
    if (failure !== undefined) return Promise.reject(failure);
    return Promise.resolve({ redirectTo: url.endsWith('/approval') ? CLAUDE : 'https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st' });
  });
  assign = vi.fn<(url: string | URL) => void>();
  navigate = vi.fn(() => Promise.resolve());
  Object.assign(globalThis, { useApi: () => api, definePageMeta: () => undefined, useHead: () => undefined, useRoute: () => ({ query: { transaction: T } }), navigateTo: navigate });
  vi.spyOn(window.location, 'assign').mockImplementation(assign);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function open() {
  const wrapper = mount(ConsentPage, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const enabled = (wrapper: Awaited<ReturnType<typeof open>>): boolean => wrapper.findAll('button').every((button) => button.attributes('disabled') === undefined);

describe('a decision that may pass if tried again', () => {
  it.each([
    ['approval', '[data-part="consent-allow"]'],
    ['denial', '[data-part="consent-cancel"]'],
  ])('of the %s keeps the page, says so and enables the choices again', async (_step, button) => {
    failures.push(refusal({ retryable: true }));
    const wrapper = await open();
    await wrapper.get(button).trigger('click');
    await flushPromises();
    expect(navigate).not.toHaveBeenCalled();
    const notice = wrapper.get('[data-part="consent-retry"]');
    expect(notice.attributes('role')).toBe('alert');
    expect(notice.text()).toContain(es.auth.mcp.consent.retry.title);
    expect(notice.text()).toContain(es.auth.mcp.consent.retry.text);
    expect(enabled(wrapper)).toBe(true);
    wrapper.unmount();
  });

  it('goes through when the person tries again, and the notice is gone while it does', async () => {
    failures.push(refusal({ retryable: true }));
    const wrapper = await open();
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    expect(wrapper.find('[data-part="consent-retry"]').exists()).toBe(false);
    await flushPromises();
    expect(assign).toHaveBeenCalledWith(CLAUDE);
    expect(navigate).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});

describe('the reference of a decision that may pass if tried again', () => {
  it('is in the notice, in blocks of four as the error page shows it', async () => {
    failures.push(refusal({ retryable: true }));
    const wrapper = await open();
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="consent-retry-reference"]').text()).toBe('Referencia: ABCD 2345');
    wrapper.unmount();
  });

  it('is left out when the BFF answered none of the right shape', async () => {
    failures.push(refusal({ retryable: true, reference: 'not a reference' }));
    const wrapper = await open();
    await wrapper.get('[data-part="consent-cancel"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="consent-retry"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="consent-retry-reference"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('a decision that keeps failing', () => {
  it('goes to the one error page with the reference after the third failure in a row that may pass, never looping', async () => {
    failures.push(refusal({ retryable: true, reference: 'AAAA2222' }), refusal({ retryable: true, reference: 'BBBB3333' }), refusal({ retryable: true, reference: 'CCCC4444' }));
    const wrapper = await open();
    for (const button of ['[data-part="consent-allow"]', '[data-part="consent-cancel"]']) {
      await wrapper.get(button).trigger('click');
      await flushPromises();
      expect(navigate).not.toHaveBeenCalled();
    }
    expect(wrapper.get('[data-part="consent-retry-reference"]').text()).toBe('Referencia: BBBB 3333');
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await flushPromises();
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: { reference: 'CCCC4444' } }, { replace: true });
    expect(enabled(wrapper)).toBe(false);
    wrapper.unmount();
  });
});

describe('a decision that failed for good', () => {
  it.each([
    ['a refusal without the mark', refusal({})],
    ['a mark that is not true', refusal({ retryable: 'yes' })],
    ['a failure with no answer of the BFF', new Error('offline')],
  ])('is the one error page after %s', async (_label, failure) => {
    failures.push(failure);
    const wrapper = await open();
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await flushPromises();
    expect(navigate).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-part="consent-retry"]').exists()).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
