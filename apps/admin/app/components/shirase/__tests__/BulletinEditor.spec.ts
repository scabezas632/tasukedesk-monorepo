// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bulletin } from '@tasuke/sdk';
import type { BulletinOutcome, SubmitBulletin } from '../../../composables/useBulletins';
import BulletinEditor from '../BulletinEditor.vue';
import { catalog, draft } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NOW = Date.parse('2026-12-26T09:12:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };

function make(options: { bulletin?: Bulletin; publishes?: boolean; outcomes?: BulletinOutcome[]; theirs?: Bulletin } = {}) {
  const outcomes = [...(options.outcomes ?? [])];
  const submit = vi.fn<SubmitBulletin>(async () => {
    const outcome = outcomes.shift() ?? { ok: true, id: 'b1', version: 4 };
    // As the screen does: what was saved is read again before the answer.
    if (outcome.ok) await wrapper.setProps({ bulletin: draft({ version: outcome.version ?? 4 }) });
    else if (outcome.code === 'CONCURRENT_MODIFICATION') await wrapper.setProps({ bulletin: options.theirs ?? draft({ version: 9, title: 'Otro título' }) });
    return outcome;
  });
  const wrapper = mount(BulletinEditor, {
    props: { bulletin: options.bulletin, catalog, publishes: options.publishes ?? true, submit, now: NOW } as never,
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
beforeAll(() => setDisplayTimeZone('UTC'));
afterEach(() => {
  document.body.innerHTML = '';
});

const title = (wrapper: W) => wrapper.get('[data-part="title"] input');
const message = (wrapper: W) => wrapper.get('[data-part="message"] textarea');
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const add = async (wrapper: W, name: string) => {
  await wrapper.get('[data-part="add-component"]').trigger('click');
  await wrapper.findAll('[data-part="component-choice"]').find((choice) => choice.text() === name)!.trigger('click');
};
const write = async (wrapper: W) => {
  await title(wrapper).setValue('No se puede ingresar');
  await message(wrapper).setValue('Estamos buscando la causa.');
  await add(wrapper, 'iBuilder · Ingreso');
};

describe('the editor of an incident', () => {
  it('saves a draft that has only a title, and says so', async () => {
    const { wrapper, submit } = make();
    await title(wrapper).setValue('Algo falla');
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledWith({ kind: 'create', body: { kind: 'INCIDENT', title: 'Algo falla', text: '', stage: 'INVESTIGATING', startedAt: '2026-12-26T09:12:00.000Z', components: [], audience: { kind: 'ALL' } } });
    expect(wrapper.emitted('saved')).toEqual([['b1']]);
    expect(wrapper.get('[data-part="saved-at"]').text()).toContain('Borrador guardado a las 09:12');
  });

  it('asks for a title before it sends anything', async () => {
    const { wrapper, submit } = make();
    await click(wrapper, 'save');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Escribe un título.');
  });

  it('adds components from the catalog with their state, and takes them out', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await wrapper.get('input[type="radio"][value="DOWN"]').setValue();
    await click(wrapper, 'save');
    expect((submit.mock.calls[0]![0] as { body: { components: unknown } }).body.components).toEqual([{ componentId: 'c1', impact: 'DOWN' }]);
    await click(wrapper, 'remove-component');
    expect(wrapper.find('[data-part="chosen-component"]').exists()).toBe(false);
  });

  it('shows what the customer will read and which widgets do not see it', async () => {
    const { wrapper } = make();
    await write(wrapper);
    const preview = wrapper.get('[data-part="preview"]');
    expect(preview.text()).toContain('No se puede ingresar');
    expect(preview.text()).toContain('Estamos buscando la causa.');
    expect(preview.text()).toContain('Ingreso');
    expect(preview.text()).not.toContain('Me pasa lo mismo');
    expect(preview.text()).toContain('Widget Agilice no ve este comunicado.');
    expect(preview.findAll('option').map((option) => option.text())).toEqual(['Widget iBuilder']);
  });

  it('warns that every system reads the same text when the components are of several groups', async () => {
    const { wrapper } = make();
    await add(wrapper, 'iBuilder · Ingreso');
    expect(wrapper.find('[data-part="systems"]').exists()).toBe(false);
    await add(wrapper, 'Agilice · Documentos');
    expect(wrapper.get('[data-part="systems"]').text()).toContain('publica dos comunicados');
  });

  it('offers to publish only to who publishes, and says who does', () => {
    const { wrapper } = make({ publishes: false });
    expect(wrapper.find('[data-part="review"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Un Publicador lo publica.');
  });

  it('saves, reads again and lists every widget of the answer before publishing', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await click(wrapper, 'review');
    const widgets = wrapper.findAll('[data-part="publish-widget"]').map((row) => row.text());
    expect(widgets).toEqual(['Widget iBuilderMuestra IngresoLo ve', 'Widget AgiliceNo muestra ninguno de estos componentesNo lo ve']);
    expect(wrapper.get('[data-part="publish"]').text()).toBe('Publicar para el Widget iBuilder');
    await click(wrapper, 'publish');
    expect(submit).toHaveBeenLastCalledWith({ kind: 'publish', id: 'b1', body: { expectedVersion: 4 } });
    expect(wrapper.emitted('published')).toEqual([['b1']]);
  });

  it('warns that no customer will see it when no widget shows it', async () => {
    const nobody = draft({ widgets: [{ kind: 'PRODUCT', id: 'w1', name: 'iBuilder', products: [], componentIds: [] }] });
    const { wrapper } = make({ bulletin: nobody });
    await click(wrapper, 'review');
    await wrapper.setProps({ bulletin: draft({ version: 4, widgets: nobody.widgets }) });
    expect(wrapper.get('[data-part="publish-nobody"]').text()).toContain('Ningún cliente lo verá');
    expect(wrapper.get('[data-part="publish"]').text()).toBe('Publicar sin que nadie lo vea');
  });

  it('asks for a component and a message before the publish dialog', async () => {
    const { wrapper, submit } = make();
    await title(wrapper).setValue('Algo falla');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Para publicar hacen falta');
  });

  it('keeps what was typed when somebody else changed it, and only sends again when asked', async () => {
    const { wrapper, submit } = make({ bulletin: draft(), outcomes: [{ ok: false, code: 'CONCURRENT_MODIFICATION' }] });
    await title(wrapper).setValue('Lo que escribí');
    await click(wrapper, 'save');
    expect((title(wrapper).element as HTMLInputElement).value).toBe('Lo que escribí');
    expect(wrapper.get('[data-part="notice"]').text()).toContain('Si guardas, queda lo tuyo');
    expect(submit).toHaveBeenCalledTimes(1);
    await click(wrapper, 'save');
    expect((submit.mock.calls[1]![0] as { body: { expectedVersion: number } }).body.expectedVersion).toBe(9);
  });

  it('takes what the other person saved, when that is what one wants', async () => {
    const { wrapper, submit } = make({ bulletin: draft(), outcomes: [{ ok: false, code: 'CONCURRENT_MODIFICATION' }] });
    await title(wrapper).setValue('Lo que escribí');
    await click(wrapper, 'save');
    await click(wrapper, 'take-theirs');
    expect((title(wrapper).element as HTMLInputElement).value).toBe('Otro título');
    expect(wrapper.find('[data-part="notice"]').exists()).toBe(false);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('offers to see it, and never to save over it, when somebody else published it meanwhile', async () => {
    const theirs = draft({ version: 9, publishedAt: '2026-12-26T09:11:00.000Z' });
    const { wrapper } = make({ bulletin: draft(), outcomes: [{ ok: false, code: 'CONCURRENT_MODIFICATION' }], theirs });
    await title(wrapper).setValue('Lo que escribí');
    await click(wrapper, 'save');
    expect(wrapper.get('[data-part="notice"]').text()).toContain('ya fue publicado');
    expect(wrapper.find('[data-part="take-theirs"]').exists()).toBe(false);
    await click(wrapper, 'see-it');
    expect(wrapper.emitted('show')).toHaveLength(1);
  });

  it('does not take to the publish dialog an incident that starts later than now', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await wrapper.get('input[type="time"]').setValue('23:00');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('No puede ser más tarde que ahora.');
    await wrapper.get('input[type="time"]').setValue('08:00');
    await click(wrapper, 'review');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('previews the time customers will read, which is the one of the message and not the start', async () => {
    const { wrapper } = make();
    await wrapper.get('input[type="time"]').setValue('08:00');
    expect(wrapper.get('[data-part="preview"]').text()).toContain('Investigando, 09:12');
  });

  it('never sends twice', async () => {
    const { wrapper, submit } = make();
    await title(wrapper).setValue('Algo falla');
    void wrapper.get('[data-part="save"]').trigger('click');
    await wrapper.get('[data-part="save"]').trigger('click');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('says whether it has unsaved text', async () => {
    const { wrapper } = make({ bulletin: draft() });
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
    await title(wrapper).setValue('x');
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
  });

  it('asks before discarding a draft', async () => {
    const { wrapper, submit } = make({ bulletin: draft(), outcomes: [{ ok: true }] });
    await click(wrapper, 'discard');
    expect(submit).not.toHaveBeenCalled();
    await wrapper.findAll('form').at(-1)!.trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'discard', id: 'b1', body: { expectedVersion: 3 } });
    expect(wrapper.emitted('discarded')).toHaveLength(1);
  });
});
