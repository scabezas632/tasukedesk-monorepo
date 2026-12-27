// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import NotificationBellContainer from '../NotificationBellContainer.vue';
import { ticketPathOf } from '../../../utils/notifications';

/** The bell itself is a stand-in: what is checked here is where the container sends a chosen notice, and at which endpoint it is marked read. */
const NotificationBell = defineComponent({
  props: { open: Boolean, unreadCount: { type: Number, default: null }, items: { type: Array, default: () => [] }, status: { type: String, default: '' }, hasMore: Boolean, align: { type: String, default: 'start' } },
  emits: ['update:open', 'select', 'mark-all', 'retry', 'more'],
  setup: (props) => () => h('div', { 'data-open': String(props.open) }),
});

const PRODUCT = 'p1';
const ticketNotice = { id: 't1', kind: 'CUSTOMER_MESSAGE' as const, ticketId: 'tk1', ticketNumber: 'IBU-1', productId: PRODUCT, createdAt: '2026-11-07T10:00:00.000Z', readAt: null };
const accountNotice = { id: 'a1', kind: 'AGENT_RENAMED', createdAt: '2026-11-07T11:00:00.000Z', readAt: null, rename: { provider: 'Google Workspace' } };

function list(notices: unknown[]) {
  return { notices: ref(notices), unreadCount: ref(1), status: ref('success'), hasMore: ref(false), load: vi.fn(), more: vi.fn(), markAll: vi.fn(), markRead: vi.fn(() => Promise.resolve()), refreshCount: vi.fn(() => Promise.resolve()) };
}

let tickets: ReturnType<typeof list>;
let mine: ReturnType<typeof list>;
const navigateTo = vi.fn(() => Promise.resolve());
const selectProduct = vi.fn();

beforeEach(() => {
  tickets = list([ticketNotice]);
  mine = list([accountNotice]);
  vi.stubGlobal('useNotifications', () => tickets);
  vi.stubGlobal('useAccountNotices', () => mine);
  vi.stubGlobal('useWorkspace', () => ({ agent: ref({ displayName: 'Ada' }), productList: ref([{ id: PRODUCT, name: 'iBuilder', prefix: 'IBU' }]), productId: ref(PRODUCT), selectProduct }));
  vi.stubGlobal('useApi', () => vi.fn());
  vi.stubGlobal('useFetch', () => ({ data: ref([]) }));
  vi.stubGlobal('useNoticeAlerts', () => ({ check: vi.fn(() => Promise.resolve()) }));
  vi.stubGlobal('usePolling', vi.fn());
  vi.stubGlobal('navigateTo', navigateTo);
});
afterEach(() => {
  vi.unstubAllGlobals();
  navigateTo.mockClear();
});

async function choose(id: string) {
  const wrapper = mount(NotificationBellContainer, { global: { stubs: { NotificationBell } } });
  const bell = wrapper.getComponent(NotificationBell);
  bell.vm.$emit('update:open', true);
  await flushPromises();
  bell.vm.$emit('select', id);
  await flushPromises();
  return wrapper;
}

describe('the bell container', () => {
  it('closes the bell on a notice about the agent, marks it read at the account endpoint and opens the profile', async () => {
    const wrapper = await choose('a1');
    expect(mine.markRead).toHaveBeenCalledWith('a1');
    expect(tickets.markRead).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith('/profile');
    expect(wrapper.get('[data-open]').attributes('data-open')).toBe('false');
  });

  it.each([
    ['a maintenance whose hour came', { kind: 'MAINTENANCE_DUE', maintenance: { bulletinId: 'b1', title: 'Mantención de documentos', moment: 'START' } }],
    ['a possible incident', { kind: 'INCIDENT_DRAFTED', incident: { bulletinId: 'b1', components: { names: ['Ingreso'], more: 0 }, groups: { names: ['iBuilder'], more: 0 }, since: '2026-11-07T10:58:00.000Z' } }],
  ])('opens the bulletin of %s, marked read at the account endpoint too', async (_what, notice) => {
    mine.notices.value = [{ id: 'a2', createdAt: '2026-11-07T11:00:00.000Z', readAt: null, ...notice }];
    const wrapper = await choose('a2');
    expect(mine.markRead).toHaveBeenCalledWith('a2');
    expect(navigateTo).toHaveBeenCalledWith('/shirase/bulletins/b1');
    expect(wrapper.get('[data-open]').attributes('data-open')).toBe('false');
  });

  it('keeps a ticket notice on its own route, marked read at the ticket notices endpoint', async () => {
    const wrapper = await choose('t1');
    expect(tickets.markRead).toHaveBeenCalledWith('t1');
    expect(mine.markRead).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith(ticketPathOf(ticketNotice));
    expect(wrapper.get('[data-open]').attributes('data-open')).toBe('false');
  });
});
