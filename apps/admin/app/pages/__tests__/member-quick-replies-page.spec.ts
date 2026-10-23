// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import MyQuickRepliesPage from '../product/my-quick-replies.vue';
import TeamQuickRepliesPage from '../product/team-quick-replies.vue';

/**
 * The quick replies every member of the product keeps (ADR-0080 §2, §9), outside Nuxt: those of their teams, and their own. The configuration screens answer `forbidden` to
 * who does not administer the product; these pages open to any member once the product's directory is read.
 */
const PRODUCT = 'p1';
const team = (id: string, name: string, level: number) => ({ id, name, level, helpDesk: level === 1, memberIds: [], productId: PRODUCT });
const TEAMS = [team('desk', 'Mesa de ayuda', 1), team('tech', 'Tecnología', 2), team('ops', 'Operaciones', 2)];
let api: ReturnType<typeof vi.fn>;
let role: 'PRODUCT_ADMIN' | 'AGENT' | 'NONE';
let teamIds: string[];

beforeEach(() => {
  role = 'AGENT';
  teamIds = ['tech'];
  api = vi.fn((url: string) => (url.startsWith('/api/canned-responses/managed?') ? Promise.resolve({ items: [] }) : Promise.reject(new Error(`unexpected ${url}`))));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useConfigScreen: () => ({
      productId: ref(PRODUCT),
      productName: ref('Product A'),
      directory: ref({ topics: [], agents: [], teams: TEAMS }),
      state: ref(role === 'PRODUCT_ADMIN' ? 'ready' : 'forbidden'),
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
    useDirectory: () => ({ ready: ref(true), error: ref(undefined) }),
    useWorkspace: () => ({ agent: ref({ kind: 'AGENT', id: 'a', displayName: 'Ada', memberships: role === 'NONE' ? [] : [{ productId: PRODUCT, role }], teamIds }), productId: ref(PRODUCT) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const managedCalls = (): string[] => api.mock.calls.map(([url]) => url as string).filter((url) => url.startsWith('/api/canned-responses/managed?'));

describe('the quick replies of a team (ADR-0080 §2)', () => {
  it('opens to a member on the replies of their own team, a specialist one kept for internal notes', async () => {
    const wrapper = mount(TeamQuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(managedCalls()).toEqual([`/api/canned-responses/managed?productId=${PRODUCT}&scope=TEAM&teamId=tech&includeArchived=true`]);
    expect(wrapper.findAll('[data-part="quick-replies-team"] option').map((option) => option.text())).toEqual(['Tecnología']);
    await wrapper.get('[data-part="quick-reply-add"]').trigger('click');
    expect(wrapper.text()).toContain(es.config.quickReplies.usageForced);
  });

  it('lets the product administrator pick any team of the product, the help desk first', async () => {
    role = 'PRODUCT_ADMIN';
    teamIds = [];
    const wrapper = mount(TeamQuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.findAll('[data-part="quick-replies-team"] option').map((option) => option.text())).toEqual(['Mesa de ayuda', 'Operaciones', 'Tecnología']);
    await wrapper.get('[data-part="quick-replies-team"] select').setValue('ops');
    await flushPromises();
    expect(managedCalls().at(-1)).toBe(`/api/canned-responses/managed?productId=${PRODUCT}&scope=TEAM&teamId=ops&includeArchived=true`);
  });

  it('tells a member without a team of the product that there is nothing of theirs here, and reads nothing', async () => {
    teamIds = ['team-of-another-product'];
    const wrapper = mount(TeamQuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.quickReplies.team.noTeams);
    expect(managedCalls()).toEqual([]);
  });

  it('stays closed to who has no role in the product', async () => {
    role = 'NONE';
    const wrapper = mount(TeamQuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    expect(managedCalls()).toEqual([]);
  });
});

describe('«Mis respuestas rápidas» (ADR-0080 §2)', () => {
  it('opens to any member on their own replies, with nothing to say they have none yet', async () => {
    const wrapper = mount(MyQuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(managedCalls()).toEqual([`/api/canned-responses/managed?productId=${PRODUCT}&scope=PERSONAL&includeArchived=true`]);
    expect(wrapper.get('h1').text()).toBe(es.config.quickReplies.personal.title);
    expect(wrapper.text()).toContain(es.config.quickReplies.empty.PERSONAL);
  });

  it('stays closed to who has no role in the product', async () => {
    role = 'NONE';
    const wrapper = mount(MyQuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    expect(managedCalls()).toEqual([]);
  });
});
