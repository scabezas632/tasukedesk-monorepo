// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bulletin } from '@tasuke/sdk';
import type { BulletinOutcome, SubmitBulletin } from '../../../composables/useBulletins';
import BulletinView from '../BulletinView.vue';
import { bulletin, catalog, draft } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');

function make(options: { bulletin?: Bulletin; publishes?: boolean; outcome?: BulletinOutcome; theirs?: Bulletin; focusComposer?: boolean } = {}) {
  const submit = vi.fn<SubmitBulletin>(async () => {
    const outcome = options.outcome ?? { ok: true, version: 4 };
    if (!outcome.ok) await wrapper.setProps({ bulletin: options.theirs ?? bulletin({ version: 8 }) });
    return outcome;
  });
  const wrapper = mount(BulletinView, {
    props: { bulletin: options.bulletin ?? bulletin(), catalog, publishes: options.publishes ?? true, submit, now: NOW, focusComposer: options.focusComposer ?? false } as never,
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

const message = (wrapper: W) => wrapper.get('[data-part="composer"] textarea');
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('a published incident', () => {
  it('lists the updates newest first, marking the edited ones, with its components and where it is seen', () => {
    const { wrapper } = make();
    const updates = wrapper.findAll('[data-part="update"]').map((row) => row.text());
    expect(updates[0]).toContain('Identificado10:00, Grace Hopper');
    expect(updates[1]).toContain('Editada');
    expect(wrapper.get('[data-part="side-components"]').text()).toContain('Ingreso');
    expect(wrapper.get('[data-part="side-seen"]').text()).toContain('Widget iBuilder');
    expect(wrapper.get('[data-part="side-seen"]').text()).not.toContain('Widget Agilice');
    expect(wrapper.text()).toContain('Lo ve el Widget iBuilder.');
  });

  it('publishes an update with the stage chosen and clears the composer', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('input[type="radio"][value="MONITORING"]').setValue();
    await message(wrapper).setValue('Ya se puede ingresar.');
    await click(wrapper, 'publish-update');
    expect(submit).toHaveBeenCalledWith({ kind: 'post', id: 'b1', body: { expectedVersion: 3, stage: 'MONITORING', text: 'Ya se puede ingresar.' } });
    expect((message(wrapper).element as HTMLTextAreaElement).value).toBe('');
  });

  it('says in the button that «Resuelto» closes the incident', async () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="publish-update"]').text()).toBe('Publicar');
    await wrapper.get('input[type="radio"][value="RESOLVED"]').setValue();
    expect(wrapper.get('[data-part="publish-update"]').text()).toBe('Publicar y cerrar el incidente');
  });

  it('asks for a message, and keeps it when somebody else got there first', async () => {
    const { wrapper, submit } = make({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' } });
    await click(wrapper, 'publish-update');
    expect(submit).not.toHaveBeenCalled();
    await message(wrapper).setValue('Mi texto');
    await click(wrapper, 'publish-update');
    expect((message(wrapper).element as HTMLTextAreaElement).value).toBe('Mi texto');
    expect(wrapper.text()).toContain('Otra persona cambió este comunicado');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('focuses the composer when the address asks for it, and a poll never writes over it', async () => {
    const { wrapper } = make({ focusComposer: true });
    await flushPromises();
    expect(document.activeElement).toBe(message(wrapper).element);
    await message(wrapper).setValue('A medias');
    await wrapper.setProps({ bulletin: bulletin({ version: 5 }) });
    expect((message(wrapper).element as HTMLTextAreaElement).value).toBe('A medias');
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
  });

  it('corrects an update in place with the version it had when it was opened', async () => {
    const { wrapper, submit } = make();
    await wrapper.findAll('[data-part="correct"]')[0]!.trigger('click');
    await wrapper.setProps({ bulletin: bulletin({ version: 6 }) });
    await wrapper.get('[data-part="correction"] textarea').setValue('Encontramos la causa: un cambio.');
    await click(wrapper, 'save-correction');
    expect(submit).toHaveBeenCalledWith({ kind: 'correct', id: 'b1', updateId: 'u2', body: { expectedVersion: 3, text: 'Encontramos la causa: un cambio.' } });
    expect(wrapper.find('[data-part="correction"]').exists()).toBe(false);
  });

  it('changes the title and the components in a dialog', async () => {
    const { wrapper, submit } = make();
    await click(wrapper, 'change');
    await wrapper.get('[data-part="change-title"] input').setValue('Nuevo título');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'change', id: 'b1', body: { expectedVersion: 3, kind: 'INCIDENT', title: 'Nuevo título', components: [{ componentId: 'c1', impact: 'DOWN' }], audience: { kind: 'ALL' } } });
  });

  it('says what a text reads now when somebody else corrected it first', async () => {
    const [first, last] = bulletin().updates;
    const theirs = bulletin({ version: 8, updates: [first!, { ...last!, text: 'Era el servicio de ingreso.' }] });
    const { wrapper } = make({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, theirs });
    await wrapper.findAll('[data-part="correct"]')[0]!.trigger('click');
    await wrapper.get('[data-part="correction"] textarea').setValue('Mi corrección.');
    await click(wrapper, 'save-correction');
    expect((wrapper.get('[data-part="correction"] textarea').element as HTMLTextAreaElement).value).toBe('Mi corrección.');
    expect(wrapper.get('[data-part="correction"]').text()).toContain('Ahora dice: «Era el servicio de ingreso.»');
  });

  it.each([
    ['shows the title as the other person left it', 'Lo que puso otra persona', 'Lo que puso otra persona'],
    ['keeps the title typed when the other change was not about it', bulletin().title, 'Nuevo título'],
  ])('in the dialog, after somebody else got there first, %s', async (_, theirTitle, expected) => {
    const { wrapper, submit } = make({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, theirs: bulletin({ version: 8, title: theirTitle }) });
    await click(wrapper, 'change');
    const field = wrapper.get('[data-part="change-title"] input');
    await field.setValue('Nuevo título');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect((field.element as HTMLInputElement).value).toBe(expected);
    expect(wrapper.get('dialog').text()).toContain('Otra persona cambió este comunicado');
    await wrapper.get('dialog form').trigger('submit');
    expect((submit.mock.calls[1]![0] as { body: { expectedVersion: number } }).body.expectedVersion).toBe(8);
  });

  it('takes no more updates once resolved, and its texts can still be corrected', () => {
    const resolved = bulletin({ stage: 'RESOLVED', closedAt: '2026-12-26T10:30:00.000Z' });
    const { wrapper } = make({ bulletin: resolved });
    expect(wrapper.find('[data-part="composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="correct"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('no recibe más actualizaciones');
  });

  it('lets the title of a resolved one be corrected, sending its components as they were', async () => {
    const resolved = bulletin({ stage: 'RESOLVED', closedAt: '2026-12-26T10:30:00.000Z' });
    const { wrapper, submit } = make({ bulletin: resolved });
    expect(wrapper.get('[data-part="change"]').text()).toBe('Corregir el título');
    await click(wrapper, 'change');
    const dialog = wrapper.get('dialog');
    expect(dialog.find('[data-part="add-component"]').exists()).toBe(false);
    expect(dialog.find('input[type="radio"]').exists()).toBe(false);
    expect(dialog.get('[data-part="fixed-components"]').text()).toContain('Ingreso');
    await dialog.get('[data-part="change-title"] input').setValue('Título corregido');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'change', id: 'b1', body: { expectedVersion: 3, kind: 'INCIDENT', title: 'Título corregido', components: [{ componentId: 'c1', impact: 'DOWN' }], audience: { kind: 'ALL' } } });
  });

  it('is read without actions by who cannot publish, a draft included', () => {
    const { wrapper } = make({ publishes: false });
    expect(wrapper.find('[data-part="composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="correct"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="change"]').exists()).toBe(false);
    const unpublished = make({ publishes: false, bulletin: draft() }).wrapper;
    expect(unpublished.text()).toContain('Borrador sin publicar.');
    expect(unpublished.text()).toContain('Estamos mirando.');
  });
});
