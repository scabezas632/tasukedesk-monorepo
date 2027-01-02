// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { BulletinAffectedContact, BulletinAffectedContactPage } from '@tasuke/sdk';
import AffectedDialog from '../AffectedDialog.vue';
import { setDisplayTimeZone } from '../../../utils/format';

/** ADR-0173 §2: who said «Me pasa lo mismo», to the help desk of a product that knows them. */
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');
const person = (contactId: string, displayName: string, companyName: string | null = null, at = '2026-12-26T10:00:00.000Z'): BulletinAffectedContact => ({ contactId, displayName, companyName, at });
const page = (over: Partial<BulletinAffectedContactPage> = {}): BulletinAffectedContactPage => ({ total: 0, others: 0, items: [], nextCursor: null, ...over });
const FIRST = '/api/bulletins/b1/affected-contacts?limit=20';
let pages: Record<string, BulletinAffectedContactPage | Error>;
const api = vi.fn((url: string) => {
  const found = pages[url];
  return found === undefined || found instanceof Error ? Promise.reject(found ?? new Error(`unexpected ${url}`)) : Promise.resolve(found);
});
beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  pages = {};
  api.mockClear();
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function make(open = true) {
  const wrapper = mount(AffectedDialog, { props: { open, bulletinId: 'b1', closed: false, now: NOW }, global: { stubs: { NuxtLink } }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
const rows = (wrapper: W) => wrapper.findAll('[data-part="affected-person"]').map((row) => row.text());
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('who it affects', () => {
  it('reads only once it is open', async () => {
    const wrapper = await make(false);
    expect(api).not.toHaveBeenCalled();
    pages[FIRST] = page();
    await wrapper.setProps({ open: true });
    expect(api).toHaveBeenCalledWith(FIRST);
  });

  it('says that the data of somebody are frozen in the place of their name (ADR-0191 §5)', async () => {
    pages[FIRST] = page({ total: 1, items: [{ ...person('c1', 'Frozen data'), frozenAt: '2026-12-25T10:00:00.000Z', contentWithheld: true }] });
    expect(rows(await make())).toEqual([expect.stringMatching(/^Datos congelados/)]);
  });

  it('names each one with their company and when, takes to the contact, and reads more when asked', async () => {
    pages[FIRST] = page({ total: 3, items: [person('c1', 'Ana Rojas', 'Constructora Sur'), person('c2', 'Beto', null, '2026-12-25T18:00:00.000Z')], nextCursor: 'abc' });
    pages[`${FIRST}&cursor=abc`] = page({ total: 3, items: [person('c3', 'Carla')] });
    const wrapper = await make();
    expect(rows(wrapper)).toEqual([expect.stringMatching(/^Ana Rojas\s*Constructora Sur, 10:00$/), expect.stringMatching(/^Beto\s*25 dic 2026.*18:00$/)]);
    expect(wrapper.get('[data-part="affected-person"] a').attributes('href')).toBe('/contacts/c1');
    await click(wrapper, 'affected-more');
    expect(rows(wrapper)).toHaveLength(3);
    expect(wrapper.find('[data-part="affected-more"]').exists()).toBe(false);
  });

  it('says it is loading, and why it could not, with a way to try again', async () => {
    pages[FIRST] = new Error('down');
    const wrapper = mount(AffectedDialog, { props: { open: true, bulletinId: 'b1', closed: false, now: NOW }, global: { stubs: { NuxtLink } }, attachTo: document.body });
    await nextTick();
    expect(wrapper.text()).toContain('Cargando');
    await flushPromises();
    pages[FIRST] = page({ total: 1, items: [person('c1', 'Ana Rojas')] });
    await click(wrapper, 'affected-retry');
    expect(rows(wrapper)).toHaveLength(1);
  });

  it('keeps the list when more of it could not be read, and asks again', async () => {
    pages[FIRST] = page({ total: 2, items: [person('c1', 'Ana Rojas')], nextCursor: 'abc' });
    pages[`${FIRST}&cursor=abc`] = new Error('down');
    const wrapper = await make();
    await click(wrapper, 'affected-more');
    expect(rows(wrapper)).toHaveLength(1);
    pages[`${FIRST}&cursor=abc`] = page({ total: 2, items: [person('c2', 'Beto')] });
    await click(wrapper, 'affected-more');
    expect(rows(wrapper)).toHaveLength(2);
  });

  it('says what it read when it was opened last, however late an earlier answer comes', async () => {
    let answer: (late: BulletinAffectedContactPage) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise<BulletinAffectedContactPage>((resolve) => (answer = resolve)));
    const wrapper = await make();
    await wrapper.setProps({ open: false });
    pages[FIRST] = page({ total: 1, items: [person('c1', 'Ana Rojas')] });
    await wrapper.setProps({ open: true });
    await flushPromises();
    answer(page({ others: 9 }));
    await flushPromises();
    expect(rows(wrapper)).toHaveLength(1);
  });

  it.each([
    [2, 'Y 2 personas más, que no son clientes de un producto donde atiendes.'],
    [1, 'Y 1 persona más, que no es cliente de un producto donde atiendes.'],
  ])('says under the list that %s more are left out', async (others, words) => {
    pages[FIRST] = page({ total: 1, others, items: [person('c1', 'Ana Rojas')] });
    expect((await make()).get('[data-part="affected-others"]').text()).toBe(words);
  });

  it('says nothing of others when it lists them all', async () => {
    pages[FIRST] = page({ total: 1, items: [person('c1', 'Ana Rojas')] });
    expect((await make()).find('[data-part="affected-others"]').exists()).toBe(false);
  });

  it('says that none is a customer of theirs instead of the list', async () => {
    pages[FIRST] = page({ others: 4 });
    const wrapper = await make();
    expect(wrapper.text()).toContain('Ninguna es cliente de un producto donde atiendes.');
    expect(wrapper.find('ul').exists()).toBe(false);
    expect(wrapper.find('[data-part="affected-others"]').exists()).toBe(false);
  });

  it('has one way to close it', async () => {
    pages[FIRST] = page();
    const wrapper = await make();
    expect(wrapper.findAll('button')).toHaveLength(1);
    await click(wrapper, 'close');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});
