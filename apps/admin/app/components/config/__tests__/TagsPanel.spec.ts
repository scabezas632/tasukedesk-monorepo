// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Tag } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import TagsPanel from '../TagsPanel.vue';

const tag = (id: string, name: string, archived = false, color: Tag['color'] = null): Tag => ({ id, productId: 'p', name, color, archived });
const tags: Tag[] = [tag('tg-vip', 'VIP', false, 'purple'), tag('tg-churn', 'Riesgo de churn', false, 'red'), tag('tg-old', 'Migración', true)];
const ok: ConfigOutcome = { ok: true };

function make(list: Tag[] = tags, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
  const wrapper = mount(TagsPanel, { props: { productId: 'p', tags: list, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="tag-name"]').text() === name)!;
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
const act = async (target: ReturnType<typeof row>, part: string) => {
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the tag catalog of a product (ADR-0091 §1)', () => {
  it('lists the active tags by name and the archived ones last, marked in words', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="tag-name"]').map((n) => n.text())).toEqual(['Riesgo de churn', 'VIP', 'Migración']);
    expect(row(wrapper, 'Migración').get('[data-part="state"]').text()).toBe('Archivado');
    expect(row(wrapper, 'VIP').get('[data-part="state"]').text()).toBe('Activa');
    expect(row(wrapper, 'Migración').findAll('button').map((button) => button.attributes('data-part'))).toEqual(['edit', 'restore']);
    wrapper.unmount();
  });

  it('teaches how to start when there are no tags', () => {
    const { wrapper } = make([]);
    expect(wrapper.text()).toContain(es.config.tags.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('creates a tag with a name and a color of the palette, and reminds that names are no place for personal data', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="new-tag"]').trigger('click');
    const dialog = dialogOf(wrapper, es.config.tags.addTitle);
    expect(dialog.text()).toContain(es.tags.noPersonalData);
    expect(dialog.findAll('select option').map((o) => o.text())).toEqual(['Sin color', 'Gris', 'Rojo', 'Naranja', 'Amarillo', 'Verde', 'Turquesa', 'Azul', 'Morado', 'Rosa']);
    await dialog.get('input').setValue('  Seguimiento comercial ');
    await dialog.get('select').setValue('teal');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'tag.add', productId: 'p', name: 'Seguimiento comercial', color: 'teal' });
    wrapper.unmount();
  });

  it('refuses an empty name or one over 50 characters before sending', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="new-tag"]').trigger('click');
    const dialog = dialogOf(wrapper, es.config.tags.addTitle);
    await dialog.get('input').setValue('a'.repeat(51));
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.tags.nameTooLong.replace('{max}', '50'));
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('offers to restore the archived tag that holds a typed name, found in the catalog it read, when the API answers TAG_NAME_TAKEN', async () => {
    const submit = vi.fn((action: ConfigAction) => Promise.resolve<ConfigOutcome>(action.kind === 'tag.add' ? { ok: false, code: 'TAG_NAME_TAKEN' } : ok));
    const { wrapper } = make(tags, submit);
    await wrapper.get('[data-part="new-tag"]').trigger('click');
    const dialog = dialogOf(wrapper, es.config.tags.addTitle);
    await dialog.get('input').setValue('MIGRACIÓN');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="restore-offer"]').text()).toContain(es.tags.restoreOffer.replace('{name}', 'Migración'));
    await dialog.get('[data-part="restore-tag"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'tag.restore', tagId: 'tg-old' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('says TAG_NAME_TAKEN in words when an active tag holds the name', async () => {
    const { wrapper } = make(tags, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TAG_NAME_TAKEN' })));
    await wrapper.get('[data-part="new-tag"]').trigger('click');
    const dialog = dialogOf(wrapper, es.config.tags.addTitle);
    await dialog.get('input').setValue('vip');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.find('[data-part="restore-offer"]').exists()).toBe(false);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TAG_NAME_TAKEN);
    wrapper.unmount();
  });

  it('renames and recolors a tag from one dialog, sending only what changed', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'VIP'), 'edit');
    const dialog = dialogOf(wrapper, es.config.tags.editTitle.replace('{tag}', 'VIP'));
    await dialog.get('select').setValue('');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit.mock.calls.map((call) => call[0] as ConfigAction)).toEqual([{ kind: 'tag.recolor', tagId: 'tg-vip', color: null }]);
    await act(row(wrapper, 'VIP'), 'edit');
    const again = dialogOf(wrapper, es.config.tags.editTitle.replace('{tag}', 'VIP'));
    await again.get('input').setValue('Cliente VIP');
    await again.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'tag.rename', tagId: 'tg-vip', name: 'Cliente VIP' });
    wrapper.unmount();
  });

  it('edits an archived tag like any other, and offers to restore it, not to archive it again', async () => {
    const { wrapper, submit } = make();
    const archived = row(wrapper, 'Migración');
    expect(archived.find('[data-part="restore"]').exists()).toBe(true);
    expect(archived.find('[data-part="archive"]').exists()).toBe(false);
    expect(archived.find('[data-part="row-menu"]').exists()).toBe(false);
    await act(archived, 'edit');
    const dialog = dialogOf(wrapper, es.config.tags.editTitle.replace('{tag}', 'Migración'));
    await dialog.get('input').setValue('Migración 2025');
    await dialog.get('select').setValue('teal');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit.mock.calls.map((call) => call[0] as ConfigAction)).toEqual([
      { kind: 'tag.rename', tagId: 'tg-old', name: 'Migración 2025' },
      { kind: 'tag.recolor', tagId: 'tg-old', color: 'teal' },
    ]);
    wrapper.unmount();
  });

  it('archives an active tag and restores an archived one', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'VIP'), 'archive');
    const archive = dialogOf(wrapper, es.config.tags.archiveTitle.replace('{tag}', 'VIP'));
    expect(archive.text()).toContain(es.config.tags.archiveText);
    await archive.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'tag.archive', tagId: 'tg-vip' });
    await act(row(wrapper, 'Migración'), 'restore');
    await dialogOf(wrapper, es.config.tags.restoreTitle.replace('{tag}', 'Migración')).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'tag.restore', tagId: 'tg-old' });
    wrapper.unmount();
  });
});
