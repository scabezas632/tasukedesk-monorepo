// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { AgentMe, Bulletin, BulletinLinkedProduct } from '@tasuke/sdk';
import CommonReplyDialog from '../../tickets/CommonReplyDialog.vue';
import BulletinView from '../BulletinView.vue';
import { bulletin, catalog, maintenanceBulletin, statusPage } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

/** ADR-0173 §5: the common reply to the tickets linked to a bulletin: one goes out by product, from its card or from the step after closing it. */
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const NOW = Date.parse('2026-12-26T11:17:00.000Z');
const helpDesk: BulletinLinkedProduct = { productId: 'p1', productName: 'Mesa de Ayuda', count: 5, openCount: 5 };
const technology: BulletinLinkedProduct = { productId: 'p2', productName: 'Tecnología', count: 2, openCount: 2 };

let me: AgentMe;
let asked: string[];
let directoryRead: Promise<unknown>;
const directory = { defaultNewStatusId: 's1', statuses: [], topics: [], teams: [{ id: 'team1', name: 'Mesa', level: 1, helpDesk: true, memberIds: ['a1'], productId: 'p1' }], agents: [], companies: [] };
const api = vi.fn((url: string) => {
  asked.push(url);
  if (url === '/api/products/p1/directory') return directoryRead;
  if (url.endsWith('/directory')) return Promise.resolve({ ...directory, teams: [] });
  if (url.endsWith('/reply-settings')) return Promise.resolve({ signature: null, undoWindowSeconds: 10 });
  return Promise.resolve({ items: [], nextCursor: null });
});

beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  me = { kind: 'AGENT', id: 'a1', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }, { productId: 'p2', role: 'AGENT' }], teamIds: ['team1'] } as unknown as AgentMe;
  asked = [];
  directoryRead = Promise.resolve(directory);
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useWorkspace', () => ({ agent: ref(me), productList: ref([{ id: 'p1', name: 'Mesa de Ayuda' }, { id: 'p2', name: 'Tecnología' }]) }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const linkedBy = (...linkedProducts: BulletinLinkedProduct[]): Partial<Bulletin> => ({ linkedProducts, linkedTicketCount: linkedProducts.reduce((total, { count }) => total + count, 0) });
async function make(read: Bulletin, props: Record<string, unknown> = {}) {
  const wrapper = mount(BulletinView, { props: { bulletin: read, catalog, publishes: false, submit: vi.fn(), now: NOW, ...props } as never, global: { stubs: { NuxtLink } }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
const card = (wrapper: W): DOMWrapper<Element> => wrapper.find('[data-part="linked-tickets"]');
/** Each piece of its text, apart from the next one. */
const pieces = (node: Node): string[] => (node.nodeType === Node.TEXT_NODE ? [node.textContent?.trim() ?? ''].filter(Boolean) : [...node.childNodes].flatMap(pieces));
const rows = (from: DOMWrapper<Element>) => from.findAll('[data-part="linked-product"]').map((row) => pieces(row.element).join(' '));
const reply = async (from: DOMWrapper<Element>) => {
  await from.get('[data-part="reply-linked"]').trigger('click');
  await flushPromises();
};
const replying = (wrapper: W): boolean => wrapper.findAllComponents(CommonReplyDialog).length > 0;

describe('the card of the linked tickets', () => {
  it('says how many each product has, and offers the reply of the ones the agent attends', async () => {
    const wrapper = await make(bulletin(linkedBy(helpDesk, technology)));
    expect(rows(card(wrapper))).toEqual(['Mesa de Ayuda, 5 Responder a los 5', 'Tecnología, 2 Los responde su equipo']);
    const button = card(wrapper).get('[data-part="reply-linked"]');
    expect(document.getElementById(button.attributes('aria-describedby')!)?.textContent).toContain('Mesa de Ayuda');
  });

  it('counts the open ones apart when not all are, and offers nothing where none is', async () => {
    const wrapper = await make(bulletin(linkedBy({ ...helpDesk, openCount: 1 }, { ...technology, openCount: 0 }, { ...technology, productId: 'p3', productName: 'Obras', count: 1, openCount: 1 })));
    expect(rows(card(wrapper))).toEqual(['Mesa de Ayuda, 5 1 abierto Responder', 'Tecnología, 2 Ninguno abierto', 'Obras, 1 Lo responde su equipo']);
  });

  it('does not say who answers those of a product of the agent until its teams are read', async () => {
    directoryRead = new Promise(() => undefined);
    const wrapper = await make(bulletin(linkedBy(helpDesk, technology)));
    expect(rows(card(wrapper))).toEqual(['Mesa de Ayuda, 5', 'Tecnología, 2 Los responde su equipo']);
  });

  it('tells who has no role in Desk how many there are, with nobody to answer', async () => {
    me = { ...me, memberships: [], teamIds: [] };
    const wrapper = await make(bulletin(linkedBy(helpDesk)));
    expect(rows(card(wrapper))).toEqual(['Mesa de Ayuda, 5 Los responde su equipo']);
    expect(asked).toEqual([]);
  });

  it('opens the common reply of that product, and reads the tickets again once it is closed', async () => {
    const wrapper = await make(bulletin(linkedBy(helpDesk, technology)));
    expect(replying(wrapper)).toBe(false);
    await reply(card(wrapper));
    expect(wrapper.getComponent(CommonReplyDialog).props()).toMatchObject({
      open: true,
      origin: undefined,
      bulletin: { id: 'b1', title: 'No se puede ingresar a iBuilder', productId: 'p1', ownerTeamId: 'team1' },
      productName: 'Mesa de Ayuda',
      me: { id: 'a1' },
    });
    expect(asked.at(-1)).toBe('/api/products/p1/reply-settings');
    asked = [];
    (wrapper.getComponent(CommonReplyDialog).vm as unknown as { $emit: (event: string) => void }).$emit('close');
    await flushPromises();
    expect(replying(wrapper)).toBe(false);
    expect(asked).toEqual(['/api/tickets?limit=3&bulletinId=b1&sort=newest']);
  });
});

// «Al resolverlo, el panel recuerda cuántos tickets vinculados siguen abiertos.»
describe('the step after closing it', () => {
  /** What the page does with an update: it sends it, and the bulletin on screen is the one read again. */
  async function close(before: Bulletin, after: Partial<Bulletin>, built: (over: Partial<Bulletin>) => Bulletin = bulletin, answer: object = { ok: true }) {
    const wrapper: W = await make(before, {
      publishes: true,
      submit: async () => {
        await wrapper.setProps({ bulletin: built({ ...before, ...after }) });
        return answer;
      },
    });
    await wrapper.get('[data-part="composer"] textarea').setValue('Ya funciona.');
    await wrapper.get('[data-part="publish-update"]').trigger('click');
    await flushPromises();
    return wrapper;
  }
  const resolved = { stage: 'RESOLVED', closedAt: '2026-12-26T11:17:00.000Z' } as const;
  const step = (wrapper: W): DOMWrapper<Element> => wrapper.find('[data-part="closed-step"]');
  const title = (wrapper: W) => step(wrapper).element.closest('dialog')?.querySelector('h2')?.textContent?.trim();

  it('says how long an incident took, until when it is seen and what is left open, and opens the reply of a product', async () => {
    const wrapper = await close(bulletin(linkedBy({ ...helpDesk, count: 6 }, technology, { ...technology, productId: 'p3', productName: 'Obras', openCount: 0 })), resolved);
    expect(step(wrapper).element.closest('dialog')?.open).toBe(true);
    expect(title(wrapper)).toBe('Incidente resuelto');
    expect(step(wrapper).text()).toContain('Duró 2 h 5 min. Los clientes lo verán como «Resuelto» hasta mañana a las 11:17.');
    expect(step(wrapper).text()).toContain('Quedan 7 tickets vinculados abiertos');
    expect(step(wrapper).text()).toContain('El comunicado no los responde ni los cierra. Puedes contestarles a todos juntos; sale una respuesta por producto.');
    expect(rows(step(wrapper))).toEqual(['Mesa de Ayuda, 5 tickets Responder a los 5', 'Tecnología, 2 tickets Los responde su equipo']);
    await reply(step(wrapper));
    expect(step(wrapper).exists()).toBe(false);
    expect(wrapper.getComponent(CommonReplyDialog).props('bulletin')).toMatchObject({ id: 'b1', productId: 'p1' });
  });

  it('tells who attends none of them only that they are left', async () => {
    me = { ...me, teamIds: [] };
    const wrapper = await close(bulletin(linkedBy(helpDesk)), resolved);
    expect(step(wrapper).text()).toContain('El comunicado no los responde ni los cierra.');
    expect(step(wrapper).text()).not.toContain('Puedes contestarles');
    expect(rows(step(wrapper))).toEqual(['Mesa de Ayuda, 5 tickets Los responde su equipo']);
  });

  it('is left with «Listo»', async () => {
    const wrapper = await close(bulletin(linkedBy({ ...helpDesk, openCount: 1 })), resolved);
    expect(step(wrapper).text()).toContain('Queda 1 ticket vinculado abierto');
    expect(step(wrapper).text()).toContain('El comunicado no lo responde ni lo cierra.');
    expect(step(wrapper).text()).not.toContain('Puedes contestarles');
    expect(rows(step(wrapper))).toEqual(['Mesa de Ayuda, 1 ticket Responder']);
    await wrapper.get('[data-part="closed-done"]').trigger('click');
    expect(step(wrapper).exists()).toBe(false);
    expect(replying(wrapper)).toBe(false);
  });

  it('is not there when none is left open, after an update that closes nothing, nor after a refusal', async () => {
    expect(step(await close(bulletin(linkedBy({ ...helpDesk, openCount: 0 })), resolved)).exists()).toBe(false);
    expect(step(await close(bulletin(linkedBy(helpDesk)), { stage: 'MONITORING' })).exists()).toBe(false);
    expect(step(await close(bulletin(linkedBy(helpDesk)), resolved, bulletin, { ok: false, code: 'CONCURRENT_MODIFICATION' })).exists()).toBe(false);
  });

  it('is only for who closed it, not for who had the page open', async () => {
    const wrapper = await make(bulletin(linkedBy(helpDesk)), { publishes: true });
    await wrapper.setProps({ bulletin: bulletin({ ...linkedBy(helpDesk), ...resolved }) });
    await flushPromises();
    expect(step(wrapper).exists()).toBe(false);
  });

  it('says it of a maintenance in its own words, and only what is true of who saw it', async () => {
    const finished = { stage: 'FINISHED', closedAt: '2026-12-26T11:17:00.000Z' } as const;
    const seen = await close(maintenanceBulletin(linkedBy(helpDesk)), finished, maintenanceBulletin);
    expect(title(seen)).toBe('Mantención terminada');
    expect(step(seen).text()).toContain('Los clientes la verán como «Terminada» hasta mañana a las 11:17.');
    expect(step(seen).text()).not.toContain('Duró');
    const schedule = { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: '2026-12-30T00:00:00.000Z' };
    const unseen = await close(maintenanceBulletin({ ...linkedBy(helpDesk), schedule }), finished, maintenanceBulletin);
    expect(step(unseen).text()).toContain('Ningún cliente la vio: se cerró antes del día en que la verían.');
    expect(step(unseen).text()).not.toContain('Los clientes la verán');
    const nowhere = await close(bulletin({ ...linkedBy(helpDesk), widgets: [] }), resolved);
    expect(step(nowhere).text()).toContain('Duró 2 h 5 min. Ningún cliente lo verá: ningún widget muestra estos componentes.');
    expect(step(nowhere).text()).not.toContain('Los clientes');
  });

  it('says how long a public page keeps it, unless nobody saw it there either', async () => {
    const both = await close(bulletin({ ...linkedBy(helpDesk), statusPages: [statusPage()] }), resolved);
    expect(step(both).text()).toContain('Los clientes lo verán como «Resuelto» hasta mañana a las 11:17. Queda 90 días en la página de estado.');
    const page = await close(bulletin({ ...linkedBy(helpDesk), widgets: [], statusPages: [statusPage()] }), resolved);
    expect(step(page).text()).toContain('Duró 2 h 5 min. Queda 90 días en la página de estado.');
    const untold = await close(bulletin({ ...linkedBy(helpDesk), statusPages: [statusPage({ shown: false })] }), resolved);
    expect(step(untold).text()).toContain('Los clientes lo verán como «Resuelto» hasta mañana a las 11:17.');
    expect(step(untold).text()).not.toContain('90 días');
    const schedule = { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: '2026-12-30T00:00:00.000Z' };
    const unseen = await close(maintenanceBulletin({ ...linkedBy(helpDesk), widgets: [], schedule, statusPages: [statusPage()] }), { stage: 'FINISHED', closedAt: '2026-12-26T11:17:00.000Z' }, maintenanceBulletin);
    expect(step(unseen).text()).toContain('Ningún cliente la vio: se cerró antes del día en que la verían.');
    expect(step(unseen).text()).not.toContain('90 días');
  });
});
