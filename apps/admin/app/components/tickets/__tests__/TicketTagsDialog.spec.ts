// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tag } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import TicketTagsDialog from '../TicketTagsDialog.vue';

const tag = (id: string, name: string, archived = false): Tag => ({ id, productId: 'p', name, color: null, archived });
const churn = tag('tg-churn', 'Riesgo de churn');
const vip = tag('tg-vip', 'VIP');
const migration = tag('tg-migration', 'Migración', true);
const legacy = tag('tg-legacy', 'Legado', true);

let api: ReturnType<typeof vi.fn>;
const refusal = (code: string) => Object.assign(new Error('refused'), { data: { data: { code } } });

beforeEach(() => {
  api = vi.fn(() => Promise.resolve(undefined));
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = (props: Record<string, unknown> = {}) =>
  mount(TicketTagsDialog, {
    props: { open: true, productId: 'p', tags: [churn, vip, migration, legacy], current: ['tg-migration'], canCreate: false, busy: false, refresh: vi.fn(() => Promise.resolve()), ...props },
    attachTo: document.body,
  });
type W = ReturnType<typeof make>;
const labels = (wrapper: W) => wrapper.get('[data-part="tag-choices"]').findAll('label').map((label) => label.text());
const box = (wrapper: W, label: string) => wrapper.get('[data-part="tag-choices"]').findAll('.check').find((row) => row.text() === label)!.get('input');
const type = async (wrapper: W, text: string) => wrapper.get('[data-part="tag-search"] input').setValue(text);

describe('choosing the tags of a ticket (ADR-0091 §2)', () => {
  it('offers the active tags of the product and lists an archived tag only while the ticket has it, marked, so it can be taken away', () => {
    const wrapper = make();
    expect(labels(wrapper)).toEqual(['Migración (archivada)', 'Riesgo de churn', 'VIP']);
    expect((box(wrapper, 'Migración (archivada)').element as HTMLInputElement).checked).toBe(true);
  });

  it('narrows the choices to what is typed, ignoring case and accents', async () => {
    const wrapper = make({ current: [] });
    await type(wrapper, 'CHURN');
    expect(labels(wrapper)).toEqual(['Riesgo de churn']);
  });

  it('sends only the difference: the tags to add and the ones to take away', async () => {
    const wrapper = make();
    await box(wrapper, 'VIP').setValue(true);
    await box(wrapper, 'Migración (archivada)').setValue(false);
    await wrapper.get('[data-part="submit"]').trigger('click');
    expect(wrapper.emitted('submit')).toEqual([[{ add: ['tg-vip'], remove: ['tg-migration'] }]]);
  });

  it('closes without a request when nothing changed', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="submit"]').trigger('click');
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('never offers an agent to create a tag: the search only filters (ADR-0091 §1)', async () => {
    const wrapper = make();
    await type(wrapper, 'Nueva etiqueta');
    expect(wrapper.find('[data-part="create-tag"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="restore-offer"]').exists()).toBe(false);
  });
});

describe('creating a tag from the selector, for the administrator of the product (ADR-0091 §1)', () => {
  it('creates a tag with the typed name, reads the catalog again and checks it', async () => {
    api.mockResolvedValueOnce({ id: 'tg-new' });
    const refresh = vi.fn(() => Promise.resolve());
    const wrapper = make({ canCreate: true, current: [], refresh });
    expect(wrapper.text()).toContain(es.tags.noPersonalData);
    await type(wrapper, '  Seguimiento comercial ');
    await wrapper.get('[data-part="create-tag"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/products/p/tags', { method: 'POST', body: { name: 'Seguimiento comercial', color: null } });
    expect(refresh).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ tags: [churn, vip, migration, legacy, tag('tg-new', 'Seguimiento comercial')] });
    await wrapper.get('[data-part="submit"]').trigger('click');
    expect(wrapper.emitted('submit')).toEqual([[{ add: ['tg-new'], remove: [] }]]);
  });

  it('offers to restore an archived tag whose name was typed, instead of creating another', async () => {
    const wrapper = make({ canCreate: true, current: [] });
    await type(wrapper, 'legado');
    expect(wrapper.find('[data-part="create-tag"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="restore-offer"]').text()).toContain(es.tags.restoreOffer.replace('{name}', 'Legado'));
    await wrapper.get('[data-part="restore-tag"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/tags/tg-legacy/restore', { method: 'POST' });
    await wrapper.get('[data-part="submit"]').trigger('click');
    expect(wrapper.emitted('submit')).toEqual([[{ add: ['tg-legacy'], remove: [] }]]);
  });

  it('on TAG_NAME_TAKEN finds the archived holder in the catalog, read again when the one on screen lacks it, and offers to restore it', async () => {
    // Another administrator archived «Piloto» after this catalog was read: the panel offered to create it, and the refusal names no tag.
    api.mockRejectedValueOnce(refusal('TAG_NAME_TAKEN'));
    const pilot = tag('tg-pilot', 'Piloto', true);
    const mounted: { wrapper?: W } = {};
    const refresh = vi.fn(async () => {
      await mounted.wrapper?.setProps({ tags: [churn, vip, migration, legacy, pilot] });
    });
    const wrapper = (mounted.wrapper = make({ canCreate: true, current: [], refresh }));
    await type(wrapper, 'piloto');
    await wrapper.get('[data-part="create-tag"]').trigger('click');
    await flushPromises();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-part="tag-action-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="restore-offer"]').text()).toContain(es.tags.restoreOffer.replace('{name}', 'Piloto'));
    await wrapper.get('[data-part="restore-tag"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenLastCalledWith('/api/tags/tg-pilot/restore', { method: 'POST' });
    await wrapper.get('[data-part="submit"]').trigger('click');
    expect(wrapper.emitted('submit')).toEqual([[{ add: ['tg-pilot'], remove: [] }]]);
  });

  it('says TAG_NAME_TAKEN in words when the holder is an active tag', async () => {
    api.mockRejectedValueOnce(refusal('TAG_NAME_TAKEN'));
    const mounted: { wrapper?: W } = {};
    const refresh = vi.fn(async () => {
      await mounted.wrapper?.setProps({ tags: [churn, vip, migration, legacy, tag('tg-pilot', 'Piloto')] });
    });
    const wrapper = (mounted.wrapper = make({ canCreate: true, current: [], refresh }));
    await type(wrapper, 'Piloto');
    await wrapper.get('[data-part="create-tag"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="restore-offer"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="tag-action-error"]').text()).toBe(es.errors.TAG_NAME_TAKEN);
  });

  it('says any other refusal of the creation in words', async () => {
    api.mockRejectedValueOnce(refusal('TAG_CATALOG_FULL'));
    const wrapper = make({ canCreate: true, current: [] });
    await type(wrapper, 'Otra');
    await wrapper.get('[data-part="create-tag"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="tag-action-error"]').text()).toBe(es.errors.TAG_CATALOG_FULL);
  });
});
