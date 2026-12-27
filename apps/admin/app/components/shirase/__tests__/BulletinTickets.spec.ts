// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { AgentMe, Bulletin, TicketListItem } from '@tasuke/sdk';
import BulletinView from '../BulletinView.vue';
import { bulletin, catalog, maintenanceBulletin } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';
import { toasts } from '../../../utils/toasts';

/** ADR-0173 §5: the tickets linked to a bulletin: the card of its page, all of them, and linking more. */
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');

const agent = (over: Partial<AgentMe> = {}) => ({ kind: 'AGENT', id: 'a1', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }], teamIds: ['team1'], ...over }) as AgentMe;
const directory = {
  defaultNewStatusId: 's1',
  statuses: [{ id: 's1', name: 'En curso', category: 'OPEN', archived: false, syncRole: null }],
  topics: [],
  teams: [{ id: 'team1', name: 'Mesa', level: 1, helpDesk: true, memberIds: ['a1'], productId: 'p1' }],
  agents: [],
  companies: [],
};
const item = (id: string, number: string, subject: string, over: Partial<TicketListItem> = {}) =>
  ({ id, number, subject, excerpt: '', productId: 'p1', statusId: 's1', statusCategory: 'OPEN', createdAt: '2026-12-26T10:02:00.000Z', ...over }) as TicketListItem;
const first = item('t1', 'IBU-1042', 'No me deja entrar');
const second = item('t2', 'IBU-1041', 'La app se queda cargando');
const third = item('t3', 'IBU-1040', 'Error al iniciar', { createdAt: '2026-12-25T09:40:00.000Z' });

let me: AgentMe;
let linked: TicketListItem[];
let candidates: TicketListItem[];
let results: unknown;
let calls: { url: string; body?: unknown }[];
const answer = (url: string, options?: { body?: unknown }): unknown => {
  calls.push({ url, ...(options?.body === undefined ? {} : { body: options.body }) });
  if (url.endsWith('/directory')) return directory;
  if (url === '/api/ticket-bulk-actions') {
    if (results instanceof Error) throw results;
    return { results };
  }
  if (url.startsWith('/api/tickets/search')) return { items: candidates.slice(0, 1), degraded: false, truncated: false };
  const query = new URL(url, 'http://panel').searchParams;
  const rows = query.get('bulletinId') === 'none' ? candidates : linked;
  return { items: rows.slice(0, Number(query.get('limit'))), nextCursor: null };
};
const api = vi.fn((url: string, options?: { body?: unknown }) => {
  try {
    return Promise.resolve(answer(url, options));
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
});

beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  me = agent();
  linked = [first, second, third];
  candidates = [first, second];
  results = [];
  calls = [];
  toasts.value = [];
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useWorkspace', () => ({ agent: ref(me), productList: ref([{ id: 'p1', name: 'iBuilder' }, { id: 'p2', name: 'Agilice' }]) }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function make(over: Partial<Bulletin> = {}, built: (over: Partial<Bulletin>) => Bulletin = bulletin) {
  const wrapper = mount(BulletinView, {
    props: { bulletin: built({ linkedTicketCount: 7, ...over }), catalog, publishes: false, submit: vi.fn(), now: NOW } as never,
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const rows = (wrapper: W) => wrapper.findAll('[data-part="linked-ticket"]').map((row) => row.text());
const listCalls = () => calls.filter((call) => call.url.startsWith('/api/tickets?'));
const lastQuery = () => new URL(listCalls().at(-1)!.url, 'http://panel').searchParams;

describe('the card of the linked tickets', () => {
  it('counts them, lists three with their status, each a link, and offers to see all and to link more', async () => {
    const wrapper = await make();
    expect(wrapper.text()).toContain('7 tickets vinculados');
    expect(listCalls()[0]?.url).toBe('/api/tickets?limit=3&bulletinId=b1&sort=newest');
    expect(rows(wrapper)).toHaveLength(3);
    expect(rows(wrapper)[0]).toMatch(/IBU-1042\s*No me deja entrar\s*En curso/);
    expect(wrapper.get('[data-part="linked-ticket"] a').attributes('href')).toBe('/inbox/t1');
    expect(wrapper.get('[data-part="see-linked"]').text()).toBe('Ver los 7');
    expect(wrapper.get('[data-part="link-tickets"]').text()).toContain('Vincular tickets');
  });

  it('says one in the singular, with nothing more to see', async () => {
    linked = [first];
    const wrapper = await make({ linkedTicketCount: 1 });
    expect(wrapper.text()).toContain('1 ticket vinculado');
    expect(wrapper.find('[data-part="see-linked"]').exists()).toBe(false);
  });

  it('says there are none yet', async () => {
    linked = [];
    const wrapper = await make({ linkedTicketCount: 0 });
    expect(wrapper.text()).toContain('Todavía no hay tickets vinculados.');
    expect(wrapper.find('[data-part="link-tickets"]').exists()).toBe(true);
  });

  it('shows who has no role in Desk only the number, and asks for no ticket', async () => {
    me = agent({ memberships: [] });
    const wrapper = await make();
    expect(wrapper.text()).toContain('7 tickets vinculados');
    expect(calls).toEqual([]);
    for (const part of ['linked-ticket', 'see-linked', 'link-tickets']) expect(wrapper.find(`[data-part="${part}"]`).exists()).toBe(false);
  });

  it('offers to link only to who is in a help desk team', async () => {
    me = agent({ teamIds: [] });
    const wrapper = await make();
    expect(rows(wrapper)).toHaveLength(3);
    expect(wrapper.find('[data-part="link-tickets"]').exists()).toBe(false);
  });

  it('reads the rows again when the count changes', async () => {
    const wrapper = await make();
    await wrapper.setProps({ bulletin: bulletin({ linkedTicketCount: 8 }) });
    await flushPromises();
    expect(listCalls()).toHaveLength(2);
  });
});

describe('all the linked tickets', () => {
  it('lists them, naming the product when they are of several, and says how many cannot be seen', async () => {
    linked = [first, second, third, item('t4', 'AGI-7', 'Documentos', { productId: 'p2' })];
    const wrapper = await make();
    await click(wrapper, 'see-linked');
    const dialog = wrapper.get('[data-part="linked-all"]');
    expect(listCalls().at(-1)?.url).toBe('/api/tickets?limit=30&bulletinId=b1&sort=newest');
    expect(dialog.findAll('[data-part="linked-ticket"]')).toHaveLength(4);
    expect(dialog.text()).toContain('iBuilder');
    expect(dialog.text()).toContain('Agilice');
    expect(dialog.get('[data-part="linked-hidden"]').text()).toBe('Y 3 tickets más, que no puedes ver.');
  });

  it('says it when none of them can be seen', async () => {
    linked = [];
    const wrapper = await make();
    await click(wrapper, 'see-linked');
    expect(wrapper.get('[data-part="linked-hidden"]').text()).toBe('No puedes ver ninguno de los 7 tickets vinculados.');
  });
});

describe('linking tickets from the bulletin', () => {
  const open = async (over: Partial<Bulletin> = {}, built = bulletin) => {
    const wrapper = await make(over, built);
    await click(wrapper, 'link-tickets');
    return wrapper;
  };
  const choice = (wrapper: W, id: string) => wrapper.get(`[data-part="candidate"] input[value="${id}"]`);
  const submit = (wrapper: W) => wrapper.get('[data-part="link-submit"]');
  const search = async (wrapper: W, text: string) => {
    await wrapper.get('[data-part="candidate-search"] input').setValue(text);
    await vi.advanceTimersByTimeAsync(400);
    await flushPromises();
  };

  it('asks for the open tickets of the help desks of the agent since the incident began, none ticked', async () => {
    const wrapper = await open();
    expect(wrapper.text()).toContain('Vincular tickets a este incidente');
    expect(wrapper.text()).toContain('Tickets de tus productos, abiertos desde las 09:12. Ninguno viene marcado.');
    const query = lastQuery();
    expect(query.get('bulletinId')).toBe('none');
    expect(query.getAll('ownerTeamId')).toEqual(['team1']);
    expect(query.getAll('statusCategory')).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']);
    expect(query.get('createdFrom')).toBe('2026-12-26T09:12:00.000Z');
    expect(query.get('createdTo')).toBeNull();
    expect(query.get('sort')).toBe('newest');
    expect(wrapper.findAll('[data-part="candidate"] input:checked')).toHaveLength(0);
    expect(wrapper.get('[data-part="candidate"]').text()).toMatch(/IBU-1042\s*No me deja entrar\s*10:02/);
    expect(submit(wrapper).text()).toBe('Vincular tickets');
    expect(submit(wrapper).attributes('disabled')).toBeDefined();
  });

  it('asks a maintenance since its customers see it', async () => {
    const wrapper = await open({ schedule: { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: '2026-12-24T00:00:00.000Z' } }, maintenanceBulletin);
    expect(wrapper.text()).toContain('Vincular tickets a esta mantención');
    expect(wrapper.text()).toContain('abiertos desde el 24 dic 2026');
    expect(lastQuery().get('createdFrom')).toBe('2026-12-24T00:00:00.000Z');
  });

  it('stops a day after a closed one', async () => {
    await open({ closedAt: '2026-12-26T10:30:00.000Z', stage: 'RESOLVED' });
    expect(lastQuery().get('createdTo')).toBe('2026-12-27T10:30:00.000Z');
  });

  it('asks a whole number exactly, any other text by search, and keeps the list with less than 3 characters', async () => {
    vi.useFakeTimers();
    const wrapper = await open();
    const before = calls.length;
    await search(wrapper, 'ap');
    expect(calls).toHaveLength(before);
    await search(wrapper, 'ibu-1042');
    expect(lastQuery().get('number')).toBe('IBU-1042');
    expect(lastQuery().get('bulletinId')).toBe('none');
    await search(wrapper, 'ingreso');
    expect(calls.at(-1)).toEqual({
      url: '/api/tickets/search',
      body: { q: 'ingreso', bulletinId: 'none', ownerTeamId: ['team1'], statusCategory: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'], createdFrom: '2026-12-26T09:12:00.000Z', pageSize: 30 },
    });
    expect(wrapper.findAll('[data-part="candidate"]')).toHaveLength(1);
    await search(wrapper, '');
    expect(wrapper.findAll('[data-part="candidate"]')).toHaveLength(2);
  });

  it('keeps what is ticked while searching and counts it on the button', async () => {
    vi.useFakeTimers();
    const wrapper = await open();
    await choice(wrapper, 't2').setValue(true);
    expect(submit(wrapper).text()).toBe('Vincular 1 ticket');
    await search(wrapper, 'entrar');
    await choice(wrapper, 't1').setValue(true);
    expect(submit(wrapper).text()).toBe('Vincular 2 tickets');
  });

  // 10A folds the card on a narrow screen: a tablet that turns, or a window that shrinks, must not take what was being done.
  it('stays open, with what was ticked, when the screen becomes narrow', async () => {
    let turn: (event: { matches: boolean }) => void = () => undefined;
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: (_: string, heard: typeof turn) => (turn = heard), removeEventListener: () => undefined } as unknown as MediaQueryList);
    const wrapper = await open();
    await choice(wrapper, 't2').setValue(true);
    turn({ matches: true });
    await flushPromises();
    expect(wrapper.get('details[data-part="side-affected"] summary').text()).toContain('7 tickets');
    expect(submit(wrapper).text()).toBe('Vincular 1 ticket');
    expect(submit(wrapper).element.closest('dialog')?.open).toBe(true);
    expect(listCalls().filter((call) => call.url.includes('limit=3&'))).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it('takes at most 100 at once', async () => {
    candidates = Array.from({ length: 101 }, (_, index) => item(`t${String(index)}`, `IBU-${String(index + 1)}`, 'x'));
    api.mockImplementationOnce(() => Promise.resolve(directory));
    const wrapper = await make();
    api.mockImplementationOnce(() => Promise.resolve({ items: candidates, nextCursor: null }));
    await click(wrapper, 'link-tickets');
    for (const box of wrapper.findAll<HTMLInputElement>('[data-part="candidate"] input')) await box.setValue(true);
    expect(wrapper.text()).toContain('Puedes vincular hasta 100 tickets a la vez.');
    expect(submit(wrapper).attributes('disabled')).toBeDefined();
  });

  it('links them, says how many, closes and reads the bulletin again', async () => {
    results = [{ ticketId: 't1', outcome: 'CHANGED' }, { ticketId: 't2', outcome: 'UNCHANGED' }];
    const wrapper = await open();
    await choice(wrapper, 't1').setValue(true);
    await choice(wrapper, 't2').setValue(true);
    const reads = listCalls().length;
    await click(wrapper, 'link-submit');
    expect(calls.find((call) => call.url === '/api/ticket-bulk-actions')?.body).toEqual({ ticketIds: ['t1', 't2'], action: { type: 'LINK_BULLETIN', bulletinId: 'b1' } });
    expect(toasts.value.map((toast) => toast.message)).toEqual(['2 tickets vinculados']);
    expect(wrapper.emitted('linked')).toHaveLength(1);
    expect(wrapper.find('[data-part="candidate"]').exists()).toBe(false);
    expect(listCalls().length).toBeGreaterThan(reads);
  });

  it('stays open with the refused ones by number and reason, without the linked ones', async () => {
    results = [{ ticketId: 't1', outcome: 'CHANGED' }, { ticketId: 't2', outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE' }];
    const wrapper = await open();
    await choice(wrapper, 't1').setValue(true);
    await choice(wrapper, 't2').setValue(true);
    candidates = [second];
    await click(wrapper, 'link-submit');
    expect(wrapper.get('[data-part="link-refused"]').text()).toContain('IBU-1041');
    expect(wrapper.get('[data-part="link-refused"]').text()).not.toContain('TICKET_NOT_MODIFIABLE');
    expect(wrapper.findAll('[data-part="candidate"]')).toHaveLength(1);
    expect(submit(wrapper).text()).toBe('Vincular tickets');
  });

  it('says why nothing could be linked and keeps what was ticked', async () => {
    results = Object.assign(new Error('refused'), { data: { data: { code: 'TICKET_BULLETIN_NOT_ALLOWED' } } });
    const wrapper = await open();
    await choice(wrapper, 't1').setValue(true);
    await click(wrapper, 'link-submit');
    expect(wrapper.find('[data-part="link-error"]').exists()).toBe(true);
    expect(submit(wrapper).text()).toBe('Vincular 1 ticket');
  });
});
