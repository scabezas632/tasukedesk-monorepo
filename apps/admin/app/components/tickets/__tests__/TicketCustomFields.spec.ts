// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import TicketCustomFields from '../TicketCustomFields.vue';
import type { CustomFieldsSaveOutcome } from '../TicketCustomFields.vue';

const copy = es.tickets.customFields;
const topics: Topic[] = [{ id: 'tech', name: 'Incidencia técnica', productId: 'p', parentTopicId: null, depth: 1, archived: false }];
const project = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const hidden = aField({ id: 'f3', key: 'old', label: 'Dato viejo', defaultRule: 'HIDDEN' });
const catalog = aCatalog([project, platform, hidden], [{ topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' }]);
const values: TicketCustomFieldValue[] = [{ fieldId: 'f2', key: 'platform', fill: 'MANUAL', value: 'app', label: 'App móvil' }, { fieldId: 'f3', key: 'old', fill: 'MANUAL', value: 'algo' }];

function make(props: { canEdit?: boolean; save?: () => Promise<CustomFieldsSaveOutcome>; values?: TicketCustomFieldValue[]; catalog?: typeof catalog } = {}) {
  const save = props.save ?? vi.fn(() => Promise.resolve<CustomFieldsSaveOutcome>({ ok: true }));
  const wrapper = mount(TicketCustomFields, { props: { values: props.values ?? values, catalog: 'catalog' in props ? props.catalog : catalog, topics, topicId: 'tech', canEdit: props.canEdit ?? true, save }, attachTo: document.body });
  return { wrapper, save: save as ReturnType<typeof vi.fn> };
}
const valueOf = (wrapper: ReturnType<typeof make>['wrapper'], key: string) => wrapper.get(`[data-part="custom-field-value"][data-key="${key}"]`).text();

describe('the «Campos» section of a ticket (ADR-0118 §6, §10)', () => {
  it('shows the values by their labels, an empty field as not filled, and warns of the missing required ones', () => {
    const { wrapper } = make();
    expect(wrapper.get('h3').text()).toBe(copy.title);
    expect(valueOf(wrapper, 'platform')).toBe('App móvil');
    expect(valueOf(wrapper, 'projectId')).toBe(copy.noValue);
    expect(wrapper.get('[data-part="missing-required"]').text()).toContain('Faltan campos obligatorios: «Obra»');
    wrapper.unmount();
  });

  it('folds apart the values that do not apply to the topic', () => {
    const { wrapper } = make();
    const apart = wrapper.get('[data-part="not-applicable"]');
    expect(apart.element.tagName).toBe('DETAILS');
    expect((apart.element as HTMLDetailsElement).open).toBe(false);
    expect(apart.get('summary').text()).toBe('No aplican a este tema (1)');
    expect(apart.text()).toContain('Dato viejo');
    wrapper.unmount();
  });

  it('shows nothing for a ticket without values or fields', () => {
    const { wrapper } = make({ values: [], catalog: aCatalog([]) });
    expect(wrapper.find('[data-part="custom-fields"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers no edit to an agent who cannot change the ticket, nor without the catalog', () => {
    expect(make({ canEdit: false }).wrapper.find('[data-part="edit-custom-fields"]').exists()).toBe(false);
    const { wrapper } = make({ catalog: undefined });
    expect(wrapper.find('[data-part="edit-custom-fields"]').exists()).toBe(false);
    expect(valueOf(wrapper, 'platform')).toBe('App móvil');
    wrapper.unmount();
  });

  it('saves only what changed', async () => {
    const { wrapper, save } = make();
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="projectId"] input').setValue('Las Condes');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ projectId: 'Las Condes' });
    expect(wrapper.find('[data-part="custom-fields-form"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says a refusal beside the field it names and keeps the form open', async () => {
    const save = vi.fn(() => Promise.resolve<CustomFieldsSaveOutcome>({ ok: false, code: 'CUSTOM_FIELD_INVALID', fieldErrors: [{ key: 'projectId', reason: 'REQUIRED' }] }));
    const { wrapper } = make({ save });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="platform"] select').setValue('web');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-key="projectId"]').text()).toContain(copy.reasons.REQUIRED);
    expect(wrapper.get('[data-part="custom-fields-error"]').text()).toBe(es.errors.CUSTOM_FIELD_INVALID);
    wrapper.unmount();
  });
});

// ADR-0118 §7: the agent does not have the customer's options; they correct a value of site options by typing its value and its label.
describe('a list of site options in «Campos»', () => {
  const site = aField({ id: 'h1', key: 'obra', label: 'Obra afectada', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' });
  const plan = aField({ id: 'c1', key: 'plan', label: 'Plan', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
  const siteValues: TicketCustomFieldValue[] = [
    { fieldId: 'h1', key: 'obra', type: 'SELECT', fill: 'SUGGESTED', value: 'prj_123', label: 'Obra Las Condes' },
    { fieldId: 'c1', key: 'plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: 'Pro' },
  ];

  it('shows its label, never a context value, and corrects it with a value and a label', async () => {
    const { wrapper, save } = make({ values: siteValues, catalog: aCatalog([site, plan]) });
    expect(valueOf(wrapper, 'obra')).toBe('Obra Las Condes');
    expect(wrapper.find('[data-key="plan"]').exists()).toBe(false);
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    expect(wrapper.find('[data-key="plan"]').exists()).toBe(false);
    expect(wrapper.get('[data-key="obra"] [data-part="host-hint"]').text()).toBe(copy.hostHint);
    await wrapper.get('[data-key="obra"] [data-part="host-value"] input').setValue('prj_456');
    await wrapper.get('[data-key="obra"] [data-part="host-label"] input').setValue('Edificio Ñuñoa');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ obra: { value: 'prj_456', label: 'Edificio Ñuñoa' } });
    wrapper.unmount();
  });

  it('says the limits of a value of site options that is too long', async () => {
    const { wrapper, save } = make({ values: siteValues, catalog: aCatalog([site, plan]) });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="obra"] [data-part="host-label"] input').setValue('x'.repeat(121));
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.get('[data-key="obra"]').text()).toContain(copy.hostReasons.TOO_LONG);
    wrapper.unmount();
  });
});
