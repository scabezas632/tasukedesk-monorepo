// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ZendeskImportTargetProduct, ZendeskMapping } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { CATALOG, OTHER_PRODUCT_ID, PRODUCT_ID, STATUS_ID, TEAM_ID } from '../../../test-support/zendesk';
import ZendeskMappingStep from '../ZendeskMappingStep.vue';

const LABS_TEAM_ID = '9a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a19';
/** What `GET /v1/imports/zendesk/targets` answers: every product that takes tickets, its connected mailbox addresses, teams and active statuses. */
const TARGETS: ZendeskImportTargetProduct[] = [
  { id: PRODUCT_ID, name: 'Acme Desk', prefix: 'ACM', mailboxes: [{ address: 'support@acme.test' }], teams: [{ id: TEAM_ID, name: 'Tier 2' }], statuses: [{ id: STATUS_ID, name: 'On vendor', category: 'ON_HOLD' }] },
  { id: OTHER_PRODUCT_ID, name: 'Labs', prefix: 'LAB', mailboxes: [{ address: 'labs@acme.test' }, { address: 'labs2@acme.test' }], teams: [{ id: LABS_TEAM_ID, name: 'Research' }], statuses: [] },
];
const SAVED: ZendeskMapping = { brands: { '360001': { productId: PRODUCT_ID, mailboxAddress: 'support@acme.test' } } };

const make = (props: Record<string, unknown> = {}) =>
  mount(ZendeskMappingStep, { props: { catalog: CATALOG, mapping: null, savedAt: null, targets: TARGETS, ...props }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});
const select = (wrapper: ReturnType<typeof make>, part: string) => wrapper.get(`[data-part="${part}"] select`);
const optionTexts = (wrapper: ReturnType<typeof make>, part: string): string[] => select(wrapper, part).findAll('option').map((option) => option.text());

describe('the mapping step of the Zendesk import (ADR-0079 §3)', () => {
  it('offers each brand the products, then only the connected mailboxes of the chosen product, and its teams to the groups', async () => {
    const wrapper = make();

    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);

    expect(optionTexts(wrapper, 'brand-mailbox-360002')).toEqual([es.zendeskImport.map.brands.chooseMailbox, 'labs@acme.test', 'labs2@acme.test']);
    expect(optionTexts(wrapper, 'group-200')).toEqual([es.zendeskImport.map.groups.noTeam, 'Labs · Research']);
    await select(wrapper, 'brand-product-360001').setValue(PRODUCT_ID);
    expect((select(wrapper, 'brand-mailbox-360001').element as HTMLSelectElement).value).toBe('support@acme.test'); // the only connected one
    wrapper.unmount();
  });

  it('flags the brands without a product as left out, in words and with a mark', () => {
    const wrapper = make({ mapping: SAVED });

    const flag = wrapper.get('[data-part="brand-360002"] [data-part="brand-flag"]');
    expect(flag.text()).toBe(es.zendeskImport.map.brands.incomplete);
    expect(flag.find('svg').exists()).toBe(true);
    expect(wrapper.find('[data-part="brand-360001"] [data-part="brand-flag"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('tells its parent how many brands of the account are not mapped, as the form changes', async () => {
    const wrapper = make({ mapping: SAVED });
    expect(wrapper.emitted('unmapped')).toEqual([[1]]);

    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);
    await select(wrapper, 'brand-mailbox-360002').setValue('labs@acme.test');

    expect(wrapper.emitted('unmapped')?.at(-1)).toEqual([0]);
    wrapper.unmount();
  });

  it('lays the brands out as a table with a column for the brand, the product and the mailbox', () => {
    const wrapper = make({ mapping: SAVED });

    const table = wrapper.get('[data-part="brands-table"]');
    expect(table.element.tagName).toBe('TABLE');
    expect(table.attributes('aria-label')).toBe(es.zendeskImport.map.brands.title);
    expect(table.findAll('th').map((head) => head.text())).toEqual([es.zendeskImport.map.brands.columns.brand, es.zendeskImport.map.brands.columns.product, es.zendeskImport.map.brands.columns.mailbox]);
    const cells = wrapper.get('[data-part="brand-360001"]').findAll('td');
    expect(cells).toHaveLength(3);
    expect(cells[1]?.attributes('data-label')).toBe(es.zendeskImport.map.brands.columns.product);
    expect(cells[2]?.attributes('data-label')).toBe(es.zendeskImport.map.brands.columns.mailbox);
    wrapper.unmount();
  });

  it('says a brand needs its product before a mailbox can be chosen', async () => {
    const wrapper = make();
    const cell = () => wrapper.get('[data-part="brand-360002"]').findAll('td')[2];
    expect(cell()?.text()).toBe(es.zendeskImport.map.brands.chooseProductFirst);
    expect(cell()?.find('select').exists()).toBe(false);

    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);

    expect(cell()?.text()).not.toContain(es.zendeskImport.map.brands.chooseProductFirst);
    expect(cell()?.find('select').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the optional sections closed, ahead of the save, until the saved mapping holds a choice in them', () => {
    const none = make({ mapping: SAVED });
    const closed = none.get('[data-part="zendesk-mapping-optional"]');
    expect(closed.attributes('open')).toBeUndefined();
    expect(closed.element.compareDocumentPosition(none.get('[data-part="zendesk-save-mapping"]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    none.unmount();

    for (const saved of [{ groups: { '200': TEAM_ID } }, { customStatuses: { '300': STATUS_ID } }, { priorities: { urgent: 'HIGH' as const } }]) {
      const wrapper = make({ mapping: { ...SAVED, ...saved } });
      expect(wrapper.get('[data-part="zendesk-mapping-optional"]').attributes('open')).toBeDefined();
      wrapper.unmount();
    }
  });

  it('opens the optional sections again for a new revision with choices after the agent closed them', async () => {
    const wrapper = make({ mapping: { ...SAVED, groups: { '200': TEAM_ID } }, savedAt: '2026-10-23T11:00:00.000Z' });
    const details = wrapper.get('[data-part="zendesk-mapping-optional"]');
    (details.element as HTMLDetailsElement).open = false;
    await details.trigger('toggle');

    await wrapper.setProps({ mapping: { ...SAVED, priorities: { urgent: 'HIGH' } }, savedAt: '2026-10-23T12:00:00.000Z' });

    expect((details.element as HTMLDetailsElement).open).toBe(true);
    wrapper.unmount();
  });

  it('says when the mapping was saved beside the save', () => {
    const wrapper = make({ mapping: SAVED, savedAt: '2026-10-23T11:00:00.000Z' });

    expect(wrapper.get('[data-part="zendesk-mapping-foot"] [data-part="zendesk-mapping-saved"]').text()).toContain('2026');
    wrapper.unmount();
  });

  it('saves the mapped brands, the groups and statuses with a choice, and the priorities that differ from the default', async () => {
    const wrapper = make({ mapping: SAVED });

    expect(optionTexts(wrapper, 'group-200')).toEqual([es.zendeskImport.map.groups.noTeam, 'Acme Desk · Tier 2']);
    await select(wrapper, 'group-200').setValue(TEAM_ID);
    await select(wrapper, 'status-300').setValue(STATUS_ID);
    await select(wrapper, 'priority-urgent').setValue('HIGH');
    await wrapper.get('[data-part="zendesk-save-mapping"]').trigger('click');

    expect(wrapper.emitted('save')).toEqual([[{ brands: SAVED.brands, groups: { '200': TEAM_ID }, customStatuses: { '300': STATUS_ID }, priorities: { urgent: 'HIGH' } }]]);
    wrapper.unmount();
  });

  // P5 review: the form was seeded once; a mapping that arrives later (the setup read again, a file imported) must replace it.
  it('takes a new saved mapping when it arrives', async () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="brand-360001"]').text()).toContain(es.zendeskImport.map.brands.incomplete);

    await wrapper.setProps({ mapping: { ...SAVED, groups: { '200': TEAM_ID } }, savedAt: '2026-10-23T11:00:00.000Z' });

    expect(wrapper.get('[data-part="brand-360001"]').text()).not.toContain(es.zendeskImport.map.brands.incomplete);
    expect((select(wrapper, 'group-200').element as HTMLSelectElement).value).toBe(TEAM_ID);
    wrapper.unmount();
  });

  // Review advisory: the parent reading the setup again hands over a new object of the same saved mapping; unsaved edits must survive it.
  it('keeps unsaved edits when the same saved mapping is read again, and reloads on a new one', async () => {
    const savedAt = '2026-10-23T11:00:00.000Z';
    const wrapper = make({ mapping: SAVED, savedAt });
    await select(wrapper, 'group-200').setValue(TEAM_ID);

    await wrapper.setProps({ mapping: structuredClone(SAVED), savedAt });
    expect((select(wrapper, 'group-200').element as HTMLSelectElement).value).toBe(TEAM_ID);

    await wrapper.setProps({ mapping: { ...SAVED, priorities: { urgent: 'HIGH' } }, savedAt: '2026-10-23T12:00:00.000Z' });
    expect((select(wrapper, 'group-200').element as HTMLSelectElement).value).toBe('');
    expect((select(wrapper, 'priority-urgent').element as HTMLSelectElement).value).toBe('HIGH');
    wrapper.unmount();
  });

  // P5 review: a group or status left pointing at a product no brand maps any more is dropped before saving (the API would refuse it).
  it('drops the groups and statuses of a product no brand maps any more before saving', async () => {
    const wrapper = make({ mapping: { ...SAVED, groups: { '200': TEAM_ID }, customStatuses: { '300': STATUS_ID } } });

    await select(wrapper, 'brand-product-360001').setValue('');
    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);
    await select(wrapper, 'brand-mailbox-360002').setValue('labs@acme.test');
    await wrapper.get('[data-part="zendesk-save-mapping"]').trigger('click');

    expect(wrapper.emitted('save')).toEqual([[{ brands: { '360002': { productId: OTHER_PRODUCT_ID, mailboxAddress: 'labs@acme.test' } } }]]);
    wrapper.unmount();
  });

  it('does not save a brand with a product and no mailbox', async () => {
    const wrapper = make({ targets: TARGETS.map((product) => (product.id === OTHER_PRODUCT_ID ? { ...product, mailboxes: [] } : product)) });

    await select(wrapper, 'brand-product-360002').setValue(OTHER_PRODUCT_ID);
    await wrapper.get('[data-part="zendesk-save-mapping"]').trigger('click');

    expect(wrapper.emitted('save')).toBeUndefined();
    expect(wrapper.get('[data-part="brand-360002"]').text()).toContain(es.zendeskImport.map.brands.noMailbox);
    wrapper.unmount();
  });

  // P5 review: the organization administrator needs no role in a product to map to its teams and statuses, so there is nothing to warn about.
  it('offers the teams and statuses of the mapped products only, with no note about roles', () => {
    const wrapper = make({ mapping: SAVED });

    expect(optionTexts(wrapper, 'group-200')).toEqual([es.zendeskImport.map.groups.noTeam, 'Acme Desk · Tier 2']);
    expect(optionTexts(wrapper, 'status-300')).toEqual([es.zendeskImport.map.statuses.noStatus, 'Acme Desk · On vendor']);
    // The seal and the tape of what Tasuke will hold, beside the same words; the placeholder and the other choices stay words.
    expect(select(wrapper, 'status-300').find(`option[value="${STATUS_ID}"] .seal`).exists()).toBe(true);
    expect(select(wrapper, 'status-300').find('option[value=""] [data-part="mark"]').exists()).toBe(false);
    expect(select(wrapper, 'priority-urgent').find('option[value="HIGH"] .tape--high').exists()).toBe(true);
    expect(wrapper.find('[data-part="targets-notice"]').exists()).toBe(false);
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
