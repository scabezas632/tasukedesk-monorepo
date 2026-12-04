// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { forgetAgentPreferences } from '../../../composables/useAgentPreferences';
import { toasts } from '../../../utils/toasts';
import FollowButton from '../FollowButton.vue';

const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const CONTACT = '3b9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });
const preferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} as Record<string, Record<string, boolean>> };

let api: ReturnType<typeof vi.fn>;
let followed: Array<{ target: 'COMPANY' | 'CONTACT'; targetId: string }>;
let slack: () => Promise<unknown>;
let followFails: unknown;
let patchFails: unknown;
let stored: Record<string, Record<string, boolean>>;

beforeEach(() => {
  forgetAgentPreferences();
  toasts.value = [];
  followed = [];
  followFails = undefined;
  patchFails = undefined;
  stored = {};
  slack = () => Promise.resolve({ status: 'AVAILABLE' });
  api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    if (url === '/api/me/subscriptions' && options?.method === undefined) {
      return Promise.resolve({ items: followed.map((item) => ({ ...item, name: 'Acme Ltda.', companyName: null, createdAt: '2026-12-03T10:00:00.000Z' })) });
    }
    const match = /^\/api\/me\/subscriptions\/(companies|contacts)\/(.+)$/.exec(url);
    if (match !== null && options?.method === 'PUT') {
      if (followFails !== undefined) return Promise.reject(followFails);
      followed = [...followed, { target: match[1] === 'companies' ? 'COMPANY' : 'CONTACT', targetId: match[2] ?? '' }];
      return Promise.resolve(undefined);
    }
    if (match !== null && options?.method === 'DELETE') {
      followed = followed.filter((item) => item.targetId !== match[2]);
      return Promise.resolve(undefined);
    }
    if (url === '/api/me/slack-direct-messages') return slack();
    if (url === '/api/me/preferences' && options?.method === 'PATCH') {
      if (patchFails !== undefined) return Promise.reject(patchFails);
      stored = { ...stored, ...((options.body as { notifications: typeof stored }).notifications) };
      return Promise.resolve({ ...preferences, notifications: stored });
    }
    return Promise.reject(new Error(`unexpected ${options?.method ?? 'GET'} ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useWorkspace: () => ({ me: { status: ref('success'), refresh: vi.fn() }, agent: ref({ id: 'a1', preferences }) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = async (props: { target?: 'COMPANY' | 'CONTACT'; targetId?: string; name?: string } = {}) => {
  const wrapper = mount(FollowButton, { props: { target: 'COMPANY', targetId: COMPANY, name: 'Acme Ltda.', ...props }, attachTo: document.body });
  await flushPromises();
  return wrapper;
};
const button = (wrapper: Awaited<ReturnType<typeof make>>) => wrapper.get('[data-part="follow-button"]');
const popover = () => document.body.querySelector('[data-part="follow-popover"]') as HTMLElement | null;
const patches = () => api.mock.calls.filter(([url, options]) => url === '/api/me/preferences' && (options as { method?: string } | undefined)?.method === 'PATCH');

/** ADR-0140 §1: «Seguir» / «Dejar de seguir» on the page of a contact or a company, and the Slack checkbox that follows a «Seguir». */
describe('the follow button', () => {
  it('offers «Seguir» as the action while the target is not followed, and reads the list to know', async () => {
    const wrapper = await make();
    expect(api).toHaveBeenCalledWith('/api/me/subscriptions');
    expect(button(wrapper).text()).toBe('Seguir');
    expect(button(wrapper).classes()).toContain('btn--action');
  });

  it('offers «Dejar de seguir» as a secondary button while it is followed', async () => {
    followed = [{ target: 'COMPANY', targetId: COMPANY }];
    const wrapper = await make();
    expect(button(wrapper).text()).toBe('Dejar de seguir');
    expect(button(wrapper).classes()).toContain('btn--secondary');
  });

  it('shows no button while the list is not known, nor when it could not be read', async () => {
    api.mockImplementationOnce(() => Promise.reject(refusal(503, 'API_UNREACHABLE')));
    const wrapper = await make();
    expect(wrapper.find('[data-part="follow-button"]').exists()).toBe(false);
  });

  it('follows a company, and says so in a non-modal dialog labelled by its title, with focus inside', async () => {
    const wrapper = await make();
    await button(wrapper).trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/companies/${COMPANY}`, { method: 'PUT' });
    expect(button(wrapper).text()).toBe('Dejar de seguir');
    const dialog = popover();
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('false');
    expect(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Ahora sigues a Acme Ltda.');
    expect(dialog?.textContent).toContain('Te avisaremos en la campana cuando se abra un ticket de esta empresa o se le vincule uno.');
    expect(dialog?.contains(document.activeElement)).toBe(true);
  });

  it('follows a contact, and says it in the words of a person', async () => {
    const wrapper = await make({ target: 'CONTACT', targetId: CONTACT, name: 'Jane Customer' });
    await button(wrapper).trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/contacts/${CONTACT}`, { method: 'PUT' });
    expect(popover()?.textContent).toContain('Ahora sigues a Jane Customer');
    expect(popover()?.textContent).toContain('Te avisaremos en la campana cuando esta persona abra un ticket.');
    expect(popover()?.textContent).not.toContain('esta empresa');
  });

  it('closes with «Listo», and the focus goes back to the button', async () => {
    const wrapper = await make();
    await button(wrapper).trigger('click');
    await flushPromises();
    (popover()?.querySelector('[data-part="follow-done"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(button(wrapper).element);
  });

  it('closes with Escape, and the focus goes back to the button', async () => {
    const wrapper = await make();
    await button(wrapper).trigger('click');
    await flushPromises();
    popover()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(button(wrapper).element);
  });

  it('unfollows, and offers «Seguir» again with nothing to say', async () => {
    followed = [{ target: 'COMPANY', targetId: COMPANY }];
    const wrapper = await make();
    await button(wrapper).trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/companies/${COMPANY}`, { method: 'DELETE' });
    expect(button(wrapper).text()).toBe('Seguir');
    expect(popover()).toBeNull();
  });

  it('says a refused follow in a toast, stays on «Seguir» and opens nothing', async () => {
    followFails = refusal(422, 'SUBSCRIPTION_LIMIT_REACHED');
    const wrapper = await make();
    await button(wrapper).trigger('click');
    await flushPromises();
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: 'Ya sigues el máximo de 200 contactos y empresas. Deja de seguir alguno para seguir otro.' });
    expect(button(wrapper).text()).toBe('Seguir');
    expect(popover()).toBeNull();
  });
});

describe('the Slack checkbox of the follow button', () => {
  const follow = async () => {
    const wrapper = await make();
    await button(wrapper).trigger('click');
    await flushPromises();
    return wrapper;
  };
  const box = () => popover()?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;

  it('offers «Avisarme también por Slack», with what it applies to, when direct messages are available and Slack is off', async () => {
    await follow();
    expect(popover()?.querySelector('label')?.textContent).toBe('Avisarme también por Slack');
    const help = popover()?.querySelector(`#${box()?.getAttribute('aria-describedby')}`);
    expect(help?.textContent).toBe('Te llegará un mensaje directo de Tasuke Desk. Se aplica a todo lo que sigues y lo puedes cambiar en tu perfil.');
    expect(box()?.checked).toBe(false);
  });

  it('turns SLACK on for «Tickets de lo que sigo» when it is ticked, and nothing else', async () => {
    await follow();
    box()!.checked = true;
    box()!.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(patches()).toEqual([['/api/me/preferences', { method: 'PATCH', body: { notifications: { SUBSCRIPTION_TICKET: { SLACK: true } } } }]]);
    expect(box()?.checked).toBe(true);
  });

  it('says a refusal in a toast and leaves the box unticked', async () => {
    patchFails = refusal(503, 'API_UNREACHABLE');
    await follow();
    box()!.checked = true;
    box()!.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(toasts.value.at(-1)?.kind).toBe('error');
    expect(box()?.checked).toBe(false);
  });

  it.each([
    ['the organization has not turned on direct messages', () => Promise.resolve({ status: 'ORGANIZATION_OFF' })],
    ['the agent has no Slack user', () => Promise.resolve({ status: 'NO_SLACK_USER' })],
    ['Slack cannot be reached', () => Promise.reject(refusal(503, 'SLACK_UNAVAILABLE'))],
  ])('does not offer it when %s', async (_label, answer) => {
    slack = answer;
    await follow();
    expect(popover()).not.toBeNull();
    expect(box()).toBeNull();
  });

  it('does not offer it when the agent already has Slack on for what they follow', async () => {
    preferences.notifications = { SUBSCRIPTION_TICKET: { SLACK: true } };
    try {
      await follow();
      expect(box()).toBeNull();
      expect(popover()).not.toBeNull();
    } finally {
      preferences.notifications = {};
    }
  });
});
