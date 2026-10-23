// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ZendeskMapping } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { CATALOG, OTHER_PRODUCT_ID, PRODUCT_ID, STATUS_ID, TEAM_ID } from '../../../test-support/zendesk';
import ZendeskMappingStep from '../ZendeskMappingStep.vue';
import type { MappingTargets } from '../../../utils/zendesk-import';

const PRODUCTS = [
  { id: PRODUCT_ID, name: 'Acme Desk' },
  { id: OTHER_PRODUCT_ID, name: 'Labs' },
];
const MAILBOXES = [
  { address: 'support@acme.test', productId: PRODUCT_ID, status: 'CONNECTED' as const },
  { address: 'old@acme.test', productId: PRODUCT_ID, status: 'DISCONNECTED' as const },
  { address: 'labs@acme.test', productId: OTHER_PRODUCT_ID, status: 'CONNECTED' as const },
  { address: 'labs2@acme.test', productId: OTHER_PRODUCT_ID, status: 'CONNECTED' as const },
];
const TARGETS: Record<string, MappingTargets> = {
  [PRODUCT_ID]: { kind: 'ready', teams: [{ id: TEAM_ID, name: 'Tier 2' }], statuses: [{ id: STATUS_ID, name: 'On vendor', category: 'ON_HOLD' }] },
};
const SAVED: ZendeskMapping = { brands: { '360001': { productId: PRODUCT_ID, mailboxAddress: 'support@acme.test' } } };

const make = (props: Record<string, unknown> = {}) =>
  mount(ZendeskMappingStep, { props: { catalog: CATALOG, mapping: null, savedAt: null, products: PRODUCTS, mailboxes: MAILBOXES, targets: {}, ...props }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});
const select = (wrapper: ReturnType<typeof make>, part: string) => wrapper.get(`[data-part="${part}"] select`);
const optionTexts = (wrapper: ReturnType<typeof make>, part: string): string[] => select(wrapper, part).findAll('option').map((option) => option.text());

describe('the mapping step of the Zendesk import (ADR-0079 §3)', () => {
  it('offers each brand the products, then only the connected mailboxes of the chosen product, and asks for its teams and statuses', async () => {
    const wrapper = make();

    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);

    expect(optionTexts(wrapper, 'brand-mailbox-360002')).toEqual([es.zendeskImport.map.brands.chooseMailbox, 'labs@acme.test', 'labs2@acme.test']);
    expect(wrapper.emitted('needTargets')).toEqual([[OTHER_PRODUCT_ID]]);
    await select(wrapper, 'brand-product-360001').setValue(PRODUCT_ID);
    expect((select(wrapper, 'brand-mailbox-360001').element as HTMLSelectElement).value).toBe('support@acme.test'); // the only connected one
    wrapper.unmount();
  });

  it('flags the brands without a product as left out, and counts them', () => {
    const wrapper = make({ mapping: SAVED });

    expect(wrapper.get('[data-part="brand-360002"]').text()).toContain(es.zendeskImport.map.brands.incomplete);
    expect(wrapper.get('[data-part="brand-360001"]').text()).not.toContain(es.zendeskImport.map.brands.incomplete);
    expect(wrapper.get('[data-part="brands-incomplete"]').text()).toBe('1 marca sin mapear: sus tickets quedan fuera.');
    wrapper.unmount();
  });

  it('saves the mapped brands, the groups and statuses with a choice, and the priorities that differ from the default', async () => {
    const wrapper = make({ mapping: SAVED, targets: TARGETS });

    expect(optionTexts(wrapper, 'group-200')).toEqual([es.zendeskImport.map.groups.noTeam, 'Acme Desk · Tier 2']);
    await select(wrapper, 'group-200').setValue(TEAM_ID);
    await select(wrapper, 'status-300').setValue(STATUS_ID);
    await select(wrapper, 'priority-urgent').setValue('HIGH');
    await wrapper.get('[data-part="zendesk-save-mapping"]').trigger('click');

    expect(wrapper.emitted('save')).toEqual([[{ brands: SAVED.brands, groups: { '200': TEAM_ID }, customStatuses: { '300': STATUS_ID }, priorities: { urgent: 'HIGH' } }]]);
    wrapper.unmount();
  });

  it('does not save a brand with a product and no mailbox', async () => {
    const wrapper = make({ mailboxes: MAILBOXES.filter((mailbox) => mailbox.productId !== OTHER_PRODUCT_ID) });

    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);
    await wrapper.get('[data-part="zendesk-save-mapping"]').trigger('click');

    expect(wrapper.emitted('save')).toBeUndefined();
    expect(wrapper.get('[data-part="brand-360002"]').text()).toContain(es.zendeskImport.map.brands.noMailbox);
    wrapper.unmount();
  });

  it('says when the teams and statuses of a product cannot be read by this administrator', () => {
    const wrapper = make({ mapping: SAVED, targets: { [PRODUCT_ID]: { kind: 'forbidden' } } });
    expect(wrapper.text()).toContain('Para elegir equipos y estados de Acme Desk necesitas un rol en ese producto');
    expect(optionTexts(wrapper, 'group-200')).toEqual([es.zendeskImport.map.groups.noTeam]);
    wrapper.unmount();
  });

  it('reads a mapping file of the command and hands it over as it is', async () => {
    const wrapper = make();
    const input = wrapper.get('[data-part="zendesk-mapping-file"]');
    Object.defineProperty(input.element, 'files', { value: [new File([JSON.stringify(SAVED)], 'zendesk-mapping.json', { type: 'application/json' })], configurable: true });

    await input.trigger('change');
    await flushPromises();

    expect(wrapper.emitted('importFile')).toEqual([[SAVED]]);
    wrapper.unmount();
  });

  it('refuses a file that is not JSON, or one too large, without handing it over', async () => {
    const wrapper = make();
    const input = wrapper.get('[data-part="zendesk-mapping-file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['brands: {}'], 'mapping.yaml')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.text()).toContain(es.zendeskImport.errors.ZENDESK_MAPPING_UNREADABLE);

    Object.defineProperty(input.element, 'files', { value: [new File(['x'.repeat(300 * 1024)], 'big.json')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.text()).toContain(es.zendeskImport.errors.ZENDESK_MAPPING_TOO_LARGE);
    expect(wrapper.emitted('importFile')).toBeUndefined();
    wrapper.unmount();
  });

  it('offers the export of a saved mapping only', () => {
    const unsaved = make();
    expect(unsaved.find('[data-part="zendesk-export-mapping"]').exists()).toBe(false);
    unsaved.unmount();

    const saved = make({ mapping: SAVED, savedAt: '2026-10-23T11:00:00.000Z' });
    expect(saved.get('[data-part="zendesk-export-mapping"]').attributes('href')).toBe('/api/imports/zendesk/setup/export');
    saved.unmount();
  });
});
