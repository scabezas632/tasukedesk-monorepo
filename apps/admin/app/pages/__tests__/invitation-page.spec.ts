// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../i18n/locales/es.json';
import InvitationPage from '../invitation.vue';
import { REDIRECT_DELAY_MS } from '../../utils/invitation-redirect';

/** The page an invitation link opens (ADR-0069 §6), outside Nuxt: it reads the value from the fragment, drops it from the address and starts the sign-in through the BFF. */
const VALUE = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2FsZG8';
let api: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;

const refusal = (code: string, retryAfter?: string) =>
  Object.assign(new Error(code), { data: { data: { code } }, response: { headers: new Headers(retryAfter === undefined ? {} : { 'retry-after': retryAfter }) } });

beforeEach(() => {
  api = vi.fn(() => Promise.resolve({ location: 'https://accounts.example.com/authorize?state=s1' }));
  assign = vi.fn<(url: string | URL) => void>();
  Object.assign(globalThis, { useApi: () => api, definePageMeta: () => undefined, useHead: () => undefined });
  vi.spyOn(window.location, 'assign').mockImplementation(assign);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function open(address: string) {
  window.history.replaceState(null, '', address);
  const wrapper = mount(InvitationPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
}

describe('the invitation page', () => {
  it('starts the sign-in with the value of the fragment and the provider of the link, and sends the browser to the provider after a readable pause', async () => {
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    expect(api).toHaveBeenCalledWith('/api/invitation', { method: 'POST', body: { invitation: VALUE, provider: 'google' } });
    expect(assign).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="redirecting"]').text()).toBe(es.auth.invitation.redirecting);
    expect(wrapper.get('[data-part="redirecting"]').attributes('role')).toBe('status');
    vi.advanceTimersByTime(REDIRECT_DELAY_MS - 1);
    expect(assign).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(assign).toHaveBeenCalledWith('https://accounts.example.com/authorize?state=s1');
    wrapper.unmount();
  });

  it('offers to continue at once, to the same address of the provider', async () => {
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    const link = wrapper.get('[data-part="continue"]');
    expect(link.element.tagName).toBe('A');
    expect(link.attributes('href')).toBe('https://accounts.example.com/authorize?state=s1');
    expect(link.text()).toBe(es.auth.invitation.continue);
    wrapper.unmount();
  });

  it('does not send the browser away once the page is gone', async () => {
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    wrapper.unmount();
    vi.advanceTimersByTime(REDIRECT_DELAY_MS);
    expect(assign).not.toHaveBeenCalled();
  });

  it('takes the value out of the address bar before anything else', async () => {
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(VALUE);
    wrapper.unmount();
  });

  it.each([
    ['no value', '/invitation?provider=google'],
    ['a value that is not one', '/invitation?provider=google#short'],
    ['no provider', `/invitation#${VALUE}`],
  ])('says the link is not valid for %s, without asking the BFF', async (_label, address) => {
    const wrapper = await open(address);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="invitation-error"]').text()).toBe(es.errors.INVITATION_INVALID);
    wrapper.unmount();
  });

  it.each(['INVITATION_INVALID', 'UNKNOWN_PROVIDER', 'VALIDATION_FAILED'])('says the link is not valid or expired when the start is refused with %s', async (code) => {
    api.mockRejectedValueOnce(refusal(code));
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    expect(wrapper.get('[data-testid="invitation-error"]').text()).toBe(es.errors.INVITATION_INVALID);
    expect(wrapper.find('[data-part="retry"]').exists()).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says to wait when the start is braked, and tries again with the same value on request', async () => {
    api.mockRejectedValueOnce(refusal('RATE_LIMITED', '30'));
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    expect(wrapper.get('[data-testid="invitation-error"]').text()).toContain(es.errors.RATE_LIMITED);
    expect(wrapper.get('[data-testid="invitation-error"]').text()).toBe(`${es.errors.RATE_LIMITED} ${es.errors.retryAfter.replace('{seconds}', '30')}`);
    await wrapper.get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenLastCalledWith('/api/invitation', { method: 'POST', body: { invitation: VALUE, provider: 'google' } });
    vi.advanceTimersByTime(REDIRECT_DELAY_MS);
    expect(assign).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('shows Tasu waving, with its words, while the sign-in starts', async () => {
    api.mockReturnValueOnce(new Promise(() => undefined));
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-hello.webp');
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe(es.auth.login.hello);
    wrapper.unmount();
  });

  it('shows Tasu fixing, with no words of its own, when the link fails', async () => {
    const wrapper = await open('/invitation?provider=google');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-fixing.webp');
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe('');
    wrapper.unmount();
  });

  it('says the panel could not reach Tasuke when the API is down', async () => {
    api.mockRejectedValueOnce(refusal('API_UNREACHABLE'));
    const wrapper = await open(`/invitation?provider=google#${VALUE}`);
    expect(wrapper.get('[data-testid="invitation-error"]').text()).toBe(es.errors.API_UNREACHABLE);
    wrapper.unmount();
  });

  it('titles every failure, like every error notice before sign-in', async () => {
    const wrapper = await open('/invitation?provider=google');
    const notice = wrapper.get('[data-part="invitation-failed"]');
    expect(notice.classes()).toContain('notice--error');
    expect(notice.get('.notice__title').text()).toBe(es.auth.invitation.failedTitle);
    wrapper.unmount();
  });
});

// T4, proposal 5: the BFF sends an invitation whose account is already another agent's back here, without the value (ADR-0069 §6), so the page can only say what to do.
describe('the invitation page after the account was already another agent\'s', () => {
  it('says so under its title with the three steps, Tasu fixing and the way to the sign-in, without asking the BFF or retrying', async () => {
    const wrapper = await open('/invitation?provider=google&error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
    expect(api).not.toHaveBeenCalled();
    const notice = wrapper.get('[data-part="invitation-linked"]');
    expect(notice.get('.notice__title').text()).toBe(es.auth.invitation.linkedTitle);
    expect(notice.text()).toContain(es.auth.invitation.linkedIntro);
    expect(wrapper.findAll('[data-part="linked-steps"] li').map((step) => step.text())).toEqual([es.auth.invitation.linkedStep1, es.auth.invitation.linkedStep2, es.auth.invitation.linkedStep3]);
    expect(wrapper.get('[data-part="linked-steps"]').element.tagName).toBe('OL');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-fixing.webp');
    expect(wrapper.find('[data-part="retry"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="invitation-failed"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="starting"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.auth.invitation.toLogin);
    wrapper.unmount();
  });

  it('says it even when the address still has a value in its fragment, and starts nothing with it', async () => {
    const wrapper = await open(`/invitation?provider=google&error=IDENTITY_LINKED_TO_ANOTHER_AGENT#${VALUE}`);
    expect(api).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain(VALUE);
    expect(wrapper.find('[data-part="invitation-linked"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it.each(['AUTHENTICATION_FAILED', 'identity_linked_to_another_agent', 'whatever'])('reads any other error in the address (%s) as a link without a value, as before', async (error) => {
    const wrapper = await open(`/invitation?provider=google&error=${error}`);
    expect(wrapper.find('[data-part="invitation-linked"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="invitation-error"]').text()).toBe(es.errors.INVITATION_INVALID);
    wrapper.unmount();
  });
});
