// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BulletinSummary } from '@tasuke/sdk';
import type { BulletinOutcome } from '../../../composables/useBulletins';
import { setDisplayTimeZone } from '../../../utils/format';
import { toasts } from '../../../utils/toasts';
import BulletinBoardPanel from '../BulletinBoardPanel.vue';
import { alertsSummary, catalog, maintenance, person, prepared, summary } from './bulletin-fixtures';

/** ADR-0173 §6: «Varios borradores se pueden juntar a mano en uno, o sumar a un incidente publicado.» */
const NOW = Date.parse('2026-12-26T09:55:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  toasts.value = [];
});
afterEach(() => {
  document.body.innerHTML = '';
});

const of = (service: string, active = 1) => alertsSummary({ services: { names: [service], more: 0 }, total: 1, active, ...(active === 0 ? { recoveredAt: '2026-12-26T09:40:00.000Z', discardsAt: '2026-12-27T09:40:00.000Z' } : {}) });
const part = (id: string, name: string) => [{ id, name, groupName: 'iBuilder', impact: null, archived: false }];
const ingreso = prepared({ id: 'd1', title: 'Problemas en Ingreso', components: part('c1', 'Ingreso'), createdAt: '2026-12-26T09:12:00.000Z', alerts: of('ibuilder-auth') });
const onsite = prepared({ id: 'd2', version: 2, title: 'Problemas en App Onsite', components: part('c2', 'App Onsite'), createdAt: '2026-12-26T09:15:00.000Z', alerts: of('onsite-gateway') });
const asistencia = prepared({ id: 'd3', version: 4, title: 'Problemas en Asistencia', components: part('c4', 'Asistencia'), createdAt: '2026-12-26T09:52:00.000Z', alerts: of('attendance-api') });
/** Somebody writes it, and no alert of it waits for anybody. */
const written = summary({ id: 'd9', title: 'Lentitud general', publishedAt: null, lastUpdate: null, linkedTicketCount: null });

type Join = (into: string, drafts: readonly BulletinSummary[]) => Promise<BulletinOutcome>;
interface Has {
  drafts?: BulletinSummary[];
  open?: BulletinSummary[];
  publishes?: boolean;
  writes?: boolean;
}

function make({ drafts = [ingreso, onsite, asistencia], open = [], publishes = true, writes = true }: Has = {}) {
  const join = vi.fn<Join>(() => Promise.resolve({ ok: true }));
  const boardOf = (has: Has) => ({ open: has.open ?? open, drafts: has.drafts ?? drafts, closedCount: 0, discardedCount: 0 });
  const wrapper = mount(BulletinBoardPanel, {
    props: { board: boardOf({}), catalog, publishes, drafts: writes, administers: false, now: NOW, discard: () => Promise.resolve({ ok: true }), join } as never,
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  /** What the page reads by itself meanwhile, or before it answers. */
  const reads = (has: Has) => wrapper.setProps({ board: boardOf(has) });
  return { wrapper, join, reads };
}
type W = ReturnType<typeof make>['wrapper'];

const has = (wrapper: W, name: string) => wrapper.find(`[data-part="${name}"]`).exists();
const click = async (wrapper: W, name: string) => {
  await wrapper.get(`[data-part="${name}"]`).trigger('click');
  await flushPromises();
};
const rows = (wrapper: W) => wrapper.findAll('[data-part="join-row"]');
const boxes = (wrapper: W) => rows(wrapper).map((row) => row.get('input').element.checked);
const choose = async (wrapper: W, ...which: number[]) => {
  for (const index of which) await rows(wrapper)[index]!.get('input').setValue(true);
};
const isOff = (wrapper: W, name: string) => wrapper.get(`[data-part="${name}"]`).attributes('disabled') !== undefined;
const heading = (wrapper: W) => wrapper.get('[data-part="to-review"] h2');

describe('joining the drafts of one failure', () => {
  const incident = summary();
  it.each<[string, Has, string | undefined]>([
    ['two that wait', { drafts: [ingreso, onsite] }, 'Juntar borradores'],
    ['one that recovered and one that did not', { drafts: [ingreso, { ...onsite, alerts: of('onsite-gateway', 0) }] }, 'Juntar borradores'],
    ['only one', { drafts: [ingreso] }, undefined],
    ['one and an incident that customers see', { drafts: [ingreso], open: [incident] }, 'Sumar a otro incidente'],
    ['one and a draft that somebody writes', { drafts: [ingreso, written], publishes: false }, 'Sumar a otro incidente'],
    ['one and an incident, for who does not publish', { drafts: [ingreso], open: [incident], publishes: false }, undefined],
    ['one and a maintenance', { drafts: [ingreso, maintenance({ id: 'm2', publishedAt: null })], open: [maintenance()] }, undefined],
    ['two, for who only reads', { drafts: [ingreso, onsite], open: [incident], publishes: false, writes: false }, undefined],
  ])('is offered with %s', (_, board, offered) => {
    const { wrapper } = make(board);
    expect(wrapper.findAll('[data-part="join"]').map((button) => button.text())).toEqual(offered === undefined ? [] : [offered]);
  });

  it('lists them to choose, each with what brought it and the way to it', async () => {
    const { wrapper } = make({ drafts: [ingreso, { ...onsite, alerts: of('onsite-gateway', 0) }, asistencia] });
    await click(wrapper, 'join');
    expect(has(wrapper, 'alert-card')).toBe(false);
    expect(heading(wrapper).text().replace(/\s+/g, ' ')).toBe('Por revisar 3');
    // The active ones first, as in the queue.
    expect(rows(wrapper).map((row) => row.get('.cfg-strong').text())).toEqual(['Problemas en Ingreso', 'Problemas en Asistencia', 'Problemas en App Onsite']);
    const [first, , last] = rows(wrapper);
    expect(first!.text()).toContain('Alerta activa');
    expect(first!.text()).toContain('iBuilder · Ingreso. Por');
    expect(first!.get('[data-part="service"]').text()).toBe('ibuilder-auth');
    expect(first!.get('a').attributes('href')).toBe('/shirase/bulletins/d1');
    expect(last!.text()).toContain('Recuperado');
    expect(boxes(wrapper)).toEqual([false, false, false]);
    expect(document.activeElement).toBe(first!.get('input').element);
  });

  it('says how many are chosen and what becomes of them, and needs two', async () => {
    const { wrapper } = make();
    await click(wrapper, 'join');
    const said = () => [wrapper.get('[data-part="chosen"]').text(), wrapper.get('[data-part="outcome"]').text(), isOff(wrapper, 'join-one')];
    expect(said()).toEqual(['Ninguno elegido', 'Elige los que son la misma falla.', true]);
    await choose(wrapper, 0);
    expect(said()).toEqual(['1 elegido', 'Elige los que son la misma falla.', true]);
    await choose(wrapper, 1);
    expect(said()).toEqual(['2 elegidos', 'Quedan sus componentes y sus alertas en uno solo. El otro borrador desaparece.', false]);
    await choose(wrapper, 2);
    expect(said()).toEqual(['3 elegidos', 'Quedan sus componentes y sus alertas en uno solo. Los otros 2 borradores desaparecen.', false]);
  });

  it('joins them in the first that came, with the version of each one that goes', async () => {
    const { wrapper, join, reads } = make();
    join.mockImplementation(async () => {
      await reads({ drafts: [{ ...ingreso, version: 2 }, onsite] });
      return { ok: true };
    });
    await click(wrapper, 'join');
    await choose(wrapper, 2, 0);
    await click(wrapper, 'join-one');
    expect(join).toHaveBeenCalledExactlyOnceWith('d1', [asistencia]);
    expect(has(wrapper, 'join-row')).toBe(false);
    expect(wrapper.findAll('[data-part="alert-card"]')).toHaveLength(2);
    expect(document.activeElement).toBe(heading(wrapper).element);
    expect(wrapper.emitted('added')).toBeUndefined();
  });

  it.each<[string, BulletinSummary[], string, string]>([
    ['one that a person saved', [ingreso, { ...onsite, title: 'No abre la app', untouched: false }], 'd2', 'Se queda el texto de «No abre la app».'],
    ['one that a person wrote', [{ ...ingreso, untouched: false }, { ...onsite, title: 'No abre la app', createdBy: person, untouched: false }], 'd2', 'Se queda el texto de «No abre la app». Lo que se escribió en el otro se pierde.'],
  ])('keeps %s, and says whose text stays', async (_, drafts, stays, said) => {
    const { wrapper, join } = make({ drafts });
    await click(wrapper, 'join');
    await choose(wrapper, 0, 1);
    expect(wrapper.get('[data-part="outcome"]').text()).toBe(`Quedan sus componentes y sus alertas en uno solo. El otro borrador desaparece. ${said}`);
    await click(wrapper, 'join-one');
    expect(join.mock.calls.map(([into]) => into)).toEqual([stays]);
  });

  it('says why they were not joined, keeps what was chosen and goes on with them as they are now', async () => {
    const { wrapper, join, reads } = make();
    join.mockImplementationOnce(async () => {
      await reads({ drafts: [ingreso, { ...onsite, version: 3, title: 'La app no abre' }, asistencia] });
      return { ok: false, code: 'CONCURRENT_MODIFICATION' };
    });
    await click(wrapper, 'join');
    await choose(wrapper, 0, 1);
    await click(wrapper, 'join-one');
    expect(wrapper.get('[data-part="join-refusal"]').text()).toBe('Uno de los borradores cambió. Mira cómo quedó y, si aún quieres juntarlos, inténtalo de nuevo.');
    expect(boxes(wrapper)).toEqual([true, true, false]);
    await click(wrapper, 'join-one');
    expect(join.mock.calls.map(([, gone]) => gone.map(({ id, version }) => [id, version]))).toEqual([[['d2', 2]], [['d2', 3]]]);
    expect(has(wrapper, 'join-refusal')).toBe(false);
  });

  it('forgets one that is gone, and says so when that is why', async () => {
    const { wrapper, join, reads } = make();
    join.mockImplementationOnce(async () => {
      await reads({ drafts: [ingreso, asistencia] });
      return { ok: false, code: 'BULLETIN_DISCARDED' };
    });
    await click(wrapper, 'join');
    await choose(wrapper, 0, 1);
    await click(wrapper, 'join-one');
    expect(wrapper.get('[data-part="join-refusal"]').text()).toBe('Uno de ellos ya se publicó o se descartó. Mira cómo quedaron.');
    expect(boxes(wrapper)).toEqual([true, false]);
    expect(wrapper.get('[data-part="chosen"]').text()).toBe('1 elegido');
  });

  it('ends by itself when there is nothing left to join, and does not come back alone', async () => {
    const { wrapper, join, reads } = make({ drafts: [ingreso, onsite] });
    join.mockImplementationOnce(async () => {
      await reads({ drafts: [ingreso] });
      return { ok: false, code: 'BULLETIN_PUBLISHED' };
    });
    await click(wrapper, 'join');
    await choose(wrapper, 0, 1);
    await click(wrapper, 'join-one');
    expect(has(wrapper, 'alert-card')).toBe(true);
    expect(toasts.value.map(({ kind, message }) => [kind, message])).toEqual([['error', 'Uno de ellos ya se publicó o se descartó. Mira cómo quedaron.']]);
    await reads({ drafts: [ingreso, asistencia] });
    expect(has(wrapper, 'join-row')).toBe(false);
  });

  it('is left with nothing chosen, and the focus goes back to its button', async () => {
    const { wrapper, join } = make();
    await click(wrapper, 'join');
    await choose(wrapper, 0, 1);
    await click(wrapper, 'join-cancel');
    expect(has(wrapper, 'join-row')).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('[data-part="join"]').element);
    await click(wrapper, 'join');
    expect(boxes(wrapper)).toEqual([false, false, false]);
    expect(join).not.toHaveBeenCalled();
  });
});

describe('adding drafts to another incident', () => {
  const incident = summary();
  const options = (wrapper: W) => wrapper.findAll('dialog[open] [data-part="bulletin-choice"]');
  const pick = (wrapper: W, id: string) => wrapper.get(`dialog[open] input[value="${id}"]`).setValue();
  const send = async (wrapper: W) => {
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
  };
  const effect = (wrapper: W) => wrapper.findAll('dialog[open] [data-part="join-effect"]').map((line) => line.text());

  it('offers the incidents that customers see and the drafts that somebody writes, never a maintenance', async () => {
    const { wrapper } = make({ drafts: [ingreso, onsite, written], open: [incident, maintenance()] });
    await click(wrapper, 'join');
    expect(isOff(wrapper, 'join-add')).toBe(true);
    await choose(wrapper, 1);
    await click(wrapper, 'join-add');
    expect(options(wrapper).map((option) => option.text().replace(/\s+/g, ' '))).toEqual([
      expect.stringMatching(/No se puede ingresar a iBuilder.*iBuilder · Ingreso\. Desde las 09:12.*Caído/) as string,
      expect.stringMatching(/Lentitud general.*iBuilder · Ingreso\. Desde las 09:12.*Borrador/) as string,
    ]);
    expect(wrapper.get('dialog[open]').text()).toContain('El borrador desaparece y sus alertas pasan al incidente que elijas.');
    expect(wrapper.get('dialog[open] [data-part="submit"]').attributes('disabled')).toBeDefined();
  });

  it('says what changes, and goes to the one that took them in', async () => {
    const { wrapper, join } = make({ drafts: [ingreso, { ...onsite, untouched: false }, written], open: [incident] });
    await click(wrapper, 'join');
    await choose(wrapper, 0, 1);
    await click(wrapper, 'join-add');
    expect(wrapper.get('dialog[open]').text()).toContain('Los 2 borradores desaparecen y sus alertas pasan al incidente que elijas.');
    expect(effect(wrapper)).toEqual([]);
    await pick(wrapper, 'd9');
    expect(effect(wrapper)).toEqual(['Sus componentes también pasan a ese borrador, que se queda con su título y su mensaje. Lo que se escribió en los que desaparecen se pierde.']);
    await pick(wrapper, 'b1');
    expect(effect(wrapper)).toEqual(['Los componentes de las alertas activas quedan ahí como sugerencia: nada cambia para los clientes hasta que alguien los agregue. Lo que se escribió en los que desaparecen se pierde.']);
    await send(wrapper);
    expect(join).toHaveBeenCalledExactlyOnceWith('b1', [ingreso, expect.objectContaining({ id: 'd2', version: 2 })]);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(wrapper.emitted('added')).toEqual([['b1']]);
  });

  it('asks at once for the only one that waits, and only for a draft of who does not publish', async () => {
    const { wrapper } = make({ drafts: [ingreso, written], open: [incident], publishes: false });
    await click(wrapper, 'join');
    expect(has(wrapper, 'alert-card')).toBe(true);
    expect(options(wrapper)).toHaveLength(1);
    expect(options(wrapper)[0]!.text()).toContain('Lentitud general');
  });

  it('says why they were not added, and moves on to them as they are now only when they changed', async () => {
    const { wrapper, join, reads } = make({ drafts: [ingreso], open: [incident] });
    const refused = (code: string, version: number) =>
      join.mockImplementationOnce(async () => {
        await reads({ drafts: [{ ...ingreso, version, untouched: false }] });
        return { ok: false, code };
      });
    await click(wrapper, 'join');
    await pick(wrapper, 'b1');
    refused('UNKNOWN', 5);
    await send(wrapper);
    expect(has(wrapper, 'join-refusal')).toBe(true);
    refused('CONCURRENT_MODIFICATION', 6);
    await send(wrapper);
    expect(wrapper.get('dialog[open] [data-part="join-refusal"]').text()).toContain('Uno de los borradores cambió.');
    expect(effect(wrapper)[0]).toContain('Lo que se escribió en el que desaparece se pierde.');
    await send(wrapper);
    expect(join.mock.calls.map(([, gone]) => gone.map(({ version }) => version))).toEqual([[1], [1], [6]]);
  });

  it('takes its refusal with it when it is closed, back to the ones to choose', async () => {
    const { wrapper, join } = make({ open: [incident] });
    join.mockResolvedValue({ ok: false, code: 'BULLETIN_CLOSED' });
    await click(wrapper, 'join');
    await choose(wrapper, 0);
    await click(wrapper, 'join-add');
    await pick(wrapper, 'b1');
    await send(wrapper);
    expect(wrapper.findAll('[data-part="join-refusal"]').map((notice) => notice.text())).toEqual(['El comunicado ya está cerrado: solo se pueden corregir su título y sus textos.']);
    await wrapper.get('dialog[open] [data-part="cancel"]').trigger('click');
    expect(has(wrapper, 'join-refusal')).toBe(false);
    expect(boxes(wrapper)).toEqual([true, false, false]);
  });

  it('closes when none of them is left, and says why', async () => {
    const { wrapper, join, reads } = make({ drafts: [ingreso], open: [incident] });
    join.mockImplementationOnce(async () => {
      await reads({ drafts: [] });
      return { ok: false, code: 'BULLETIN_DISCARDED' };
    });
    await click(wrapper, 'join');
    await pick(wrapper, 'b1');
    await send(wrapper);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(toasts.value.map(({ message }) => message)).toEqual(['Uno de ellos ya se publicó o se descartó. Mira cómo quedaron.']);
    expect(wrapper.emitted('added')).toBeUndefined();
  });

  it('forgets the incident that was chosen once it is over', async () => {
    const { wrapper, reads } = make({ drafts: [ingreso], open: [incident, summary({ id: 'b2', title: 'Otro' })] });
    await click(wrapper, 'join');
    await pick(wrapper, 'b1');
    await reads({ open: [summary({ id: 'b2', title: 'Otro' })] });
    expect(effect(wrapper)).toEqual([]);
    expect(wrapper.get('dialog[open] [data-part="submit"]').attributes('disabled')).toBeDefined();
  });

  it('takes nobody elsewhere who had closed it before the answer came', async () => {
    let answer: (outcome: BulletinOutcome) => void = () => undefined;
    const { wrapper, join } = make({ drafts: [ingreso], open: [incident] });
    join.mockImplementation(() => new Promise<BulletinOutcome>((resolve) => (answer = resolve)));
    const ask = async () => {
      await click(wrapper, 'join');
      await pick(wrapper, 'b1');
      await wrapper.get('dialog[open] form').trigger('submit');
      await wrapper.get('dialog[open] [data-part="cancel"]').trigger('click');
    };
    await ask();
    answer({ ok: true });
    await flushPromises();
    expect(wrapper.emitted('added')).toBeUndefined();
    await ask();
    answer({ ok: false, code: 'BULLETIN_NOT_ALLOWED' });
    await flushPromises();
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(toasts.value.map(({ message }) => message)).toEqual(['No tienes permiso para hacer esto con los comunicados.']);
  });
});
