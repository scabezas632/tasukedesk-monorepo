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

  // ADR-0145 §8: «Pedir al cliente» beside the warning, for who may reply to the customer of an e-mail ticket (the detail decides it).
  describe('«Pedir al cliente»', () => {
    const mountAsking = (fields = catalog, canAsk = true) =>
      mount(TicketCustomFields, { props: { values, catalog: fields, topics, topicId: 'tech', canEdit: true, canAsk, save: vi.fn() } });
    const ask = (wrapper: ReturnType<typeof mountAsking>) => wrapper.find('[data-part="missing-required"] [data-part="ask-customer"]');

    it('asks for the missing fields the customer fills, by their names', async () => {
      const site = aField({ id: 'f9', key: 'company', label: 'Empresa', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
      const wrapper = mountAsking(aCatalog([project, platform, site], [{ topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' }]));
      expect(wrapper.get('[data-part="missing-required"]').text()).toContain('«Obra», «Empresa»');
      expect(ask(wrapper).text()).toBe('Pedir al cliente');
      await ask(wrapper).trigger('click');
      expect(wrapper.emitted('ask')).toEqual([[['Obra']]]);
    });

    it('is not offered to who cannot reply, nor when the agent fills everything that is missing', () => {
      expect(ask(mountAsking(catalog, false)).exists()).toBe(false);
      expect(ask(make().wrapper as never).exists()).toBe(false);
      const site = aField({ id: 'f9', key: 'company', label: 'Empresa', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
      const wrapper = mountAsking(aCatalog([site]));
      expect(wrapper.find('[data-part="missing-required"]').exists()).toBe(true);
      expect(ask(wrapper).exists()).toBe(false);
    });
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

// ADR-0118 §2, Q8: a multiple selection is shown by the labels kept and edited as checkboxes; one of site options line by line.
describe('a MULTI_SELECT in «Campos»', () => {
  const modules = aField({ id: 'm1', key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] });
  const sites = aField({ id: 'm2', key: 'sites', label: 'Obras', type: 'MULTI_SELECT', source: 'HOST' });
  const multiValues: TicketCustomFieldValue[] = [{ fieldId: 'm1', key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['costos'], label: ['Costos'] }];

  it('shows the labels kept and saves the options checked, in the order of the options', async () => {
    const { wrapper, save } = make({ values: multiValues, catalog: aCatalog([modules]) });
    expect(valueOf(wrapper, 'modules')).toBe('Costos');
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    const group = wrapper.get('[data-key="modules"] fieldset[data-part="multi-select"]');
    expect(group.get('legend').text()).toBe('Módulos');
    const boxes = group.findAll('input[type="checkbox"]');
    expect(boxes.map((box) => (box.element as HTMLInputElement).checked)).toEqual([false, true]);
    await boxes[0]!.setValue(true);
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ modules: ['planos', 'costos'] });
    wrapper.unmount();
  });

  it('corrects a multiple selection of site options line by line: one added, one removed', async () => {
    const stored: TicketCustomFieldValue[] = [{ fieldId: 'm2', key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_1', 'prj_2'], label: ['Obra Las Condes', 'Edificio Ñuñoa'] }];
    const { wrapper, save } = make({ values: stored, catalog: aCatalog([sites]) });
    expect(valueOf(wrapper, 'sites')).toBe('Obra Las Condes, Edificio Ñuñoa');
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    expect(wrapper.findAll('[data-key="sites"] [data-part="host-line"]')).toHaveLength(2);
    await wrapper.findAll('[data-key="sites"] [data-part="host-remove"]')[0]!.trigger('click');
    await wrapper.get('[data-key="sites"] [data-part="host-add"]').trigger('click');
    const lines = wrapper.findAll('[data-key="sites"] [data-part="host-line"]');
    expect(lines).toHaveLength(2);
    await lines[1]!.get('[data-part="host-label"] input').setValue('Obra nueva');
    await lines[1]!.get('[data-part="host-value"] input').setValue('prj_9');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ sites: [{ value: 'prj_2', label: 'Edificio Ñuñoa' }, { value: 'prj_9', label: 'Obra nueva' }] });
    wrapper.unmount();
  });
});

// ADR-0143 §4, §8: a FILE field lists its files, and an agent takes files out and picks others from the conversation; the panel never uploads into a field.
describe('a FILE field in «Campos»', () => {
  const plans = aField({ id: 'f6', key: 'plans', label: 'Planos afectados', type: 'FILE', maxFiles: 2, accepts: ['PDF', 'IMAGE'] });
  const fileCatalog = aCatalog([plans, project], [{ topicId: 'tech', fieldId: 'f6', rule: 'REQUIRED' }]);
  const stored = (name: string | null, id: string, extra: Record<string, unknown> = {}) => ({ id, filename: name, size: 2048, contentType: name === null ? 'image/png' : 'application/pdf', expired: name === null, ...extra });
  const fieldValue = (files: ReturnType<typeof stored>[]): TicketCustomFieldValue => ({ fieldId: 'f6', key: 'plans', type: 'FILE', fill: 'MANUAL', value: files.map((file) => file.id), files });
  const attachment = (id: string, filename: string, contentType = 'application/pdf') => ({ id, filename, contentType, size: 1024, scanStatus: 'CLEAN' as const, expiredAt: null });
  const pdf = (id: string, filename: string) => attachment(id, filename);
  const makeFile = (props: Record<string, unknown> = {}) => {
    const save = vi.fn(() => Promise.resolve<CustomFieldsSaveOutcome>({ ok: true }));
    const wrapper = mount(TicketCustomFields, {
      props: { values: [fieldValue([stored('plano.pdf', 'x1'), stored('corte.pdf', 'x2')])], catalog: fileCatalog, topics, topicId: 'tech', canEdit: true, save, ticketId: 't1', attachments: [pdf('x1', 'plano.pdf'), pdf('x2', 'corte.pdf')], candidates: [], ...props },
      attachTo: document.body,
    });
    return { wrapper, save };
  };
  const chooseDialog = (wrapper: ReturnType<typeof makeFile>['wrapper']) => wrapper.get('dialog');

  it('lists its files with their names and sizes, to download', () => {
    const { wrapper } = makeFile();
    const row = wrapper.get('[data-part="custom-field-value"][data-key="plans"]');
    expect(row.findAll('[data-part="attachment-download"]').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['plano.pdf', '/api/tickets/t1/attachments/x1'],
      ['corte.pdf', '/api/tickets/t1/attachments/x2'],
    ]);
    expect(row.text()).toContain('1 KB');
    expect(row.text()).not.toContain('x1');
    expect(wrapper.find('[data-part="missing-required"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('previews an image, keeps an expired file as «Adjunto expirado» and a file being copied as «Copiando…»', () => {
    const values = [fieldValue([{ ...stored('foto.png', 'p1'), contentType: 'image/png' }, stored(null, 'p2'), stored('copia.pdf', 'p3', { copying: true })])];
    const { wrapper } = makeFile({ values: [{ ...values[0], value: ['p1', 'p2', 'p3'] }], attachments: [attachment('p1', 'foto.png', 'image/png')] });
    const row = wrapper.get('[data-part="custom-field-value"][data-key="plans"]');
    expect(row.get('[data-part="attachment-thumbnail"]').attributes('src')).toBe('/api/tickets/t1/attachments/p1?disposition=inline');
    expect(row.get('[data-part="attachment-expired"]').text()).toContain(es.tickets.attachments.expired);
    expect(row.get('[data-part="attachment-copying"]').text()).toContain('copia.pdf');
    wrapper.unmount();
  });

  it('marks a required FILE field without files like any other missing field', () => {
    const { wrapper } = makeFile({ values: [] });
    expect(wrapper.get('[data-part="missing-required"]').text()).toContain('«Planos afectados»');
    expect(valueOf(wrapper, 'plans')).toBe(copy.noValue);
    wrapper.unmount();
  });

  it('lays the edit block out like the other editors: each row holds name, size and «Quitar» together, and the pick action follows the list inside the field block', async () => {
    const { wrapper } = makeFile();
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="plans"] [data-part="file-remove"]').trigger('click'); // one place free, so the pick action shows
    const block = wrapper.get('[data-key="plans"] [data-part="file-field"]');
    const rows = block.findAll('li');
    expect(rows).toHaveLength(1);
    for (const row of rows) expect(row.find('[data-part="file-name"]').exists() && row.find('[data-part="file-remove"]').exists()).toBe(true);
    const children = [...block.element.children].map((child) => child.tagName);
    expect(children.slice(-2)).toEqual(['UL', 'BUTTON']);
    expect(block.get('[data-part="file-pick"]').classes()).toContain('fields__pick');
    wrapper.unmount();
  });

  it('takes a file out by its own button, named after the file, and sends the full list without it', async () => {
    const { wrapper, save } = makeFile();
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    const remove = wrapper.get('[data-key="plans"] [data-part="file-remove"]');
    expect(remove.attributes('aria-label')).toBe('Quitar plano.pdf');
    await remove.trigger('click');
    expect(wrapper.findAll('[data-key="plans"] [data-part="file-name"]').map((name) => name.text())).toEqual(['corte.pdf']);
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ plans: ['x2'] });
    wrapper.unmount();
  });

  it('picks files of the conversation in a dialog with a title, up to the field maximum, and sends the full list', async () => {
    const candidates = [pdf('c1', 'factura.pdf'), pdf('c2', 'contrato.pdf')];
    const { wrapper, save } = makeFile({ values: [fieldValue([stored('plano.pdf', 'x1')])], candidates });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="plans"] [data-part="file-pick"]').trigger('click');
    const dialog = chooseDialog(wrapper);
    expect(dialog.get('h2').text()).toBe('Elegir archivos para Planos afectados');
    const boxes = dialog.findAll('input[type="checkbox"]');
    expect(dialog.findAll('label').map((label) => label.text())).toEqual(['factura.pdf · 1 KB', 'contrato.pdf · 1 KB']);
    await boxes[0]!.setValue(true);
    // One place is left in the field: the other file cannot be chosen too.
    expect((boxes[1]!.element as HTMLInputElement).disabled).toBe(true);
    await dialog.get('[data-part="file-pick-confirm"]').trigger('click');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ plans: ['x1', 'c1'] });
    wrapper.unmount();
  });

  it('warns next to a file the antivirus could not check, before it is chosen (ADR-0193 §4)', async () => {
    const { wrapper } = makeFile({ values: [], candidates: [{ ...pdf('c1', 'factura.pdf'), scanStatus: 'UNSCANNABLE' }, pdf('c2', 'contrato.pdf')] });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="plans"] [data-part="file-pick"]').trigger('click');
    const [warned, fine] = chooseDialog(wrapper).findAll('li');
    const notice = warned!.get('[data-part="attachment-unscannable"]');
    expect(warned!.get('input').attributes('aria-describedby')).toBe(notice.attributes('id'));
    expect(fine!.find('[data-part="attachment-unscannable"]').exists()).toBe(false);
    expect(fine!.get('input').attributes('aria-describedby')).toBeUndefined();
    wrapper.unmount();
  });

  it('offers no picking when the field is full, nor files already chosen in the form', async () => {
    const { wrapper } = makeFile({ candidates: [pdf('c1', 'factura.pdf')] });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    expect(wrapper.find('[data-key="plans"] [data-part="file-pick"]').exists()).toBe(false);
    await wrapper.get('[data-key="plans"] [data-part="file-remove"]').trigger('click');
    expect(wrapper.find('[data-key="plans"] [data-part="file-pick"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says there is nothing to choose when the customer sent no fitting file', async () => {
    const { wrapper } = makeFile({ values: [], candidates: [attachment('c9', 'video.mp4', 'video/mp4')] });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="plans"] [data-part="file-pick"]').trigger('click');
    expect(chooseDialog(wrapper).text()).toContain(copy.file.pickNone);
    expect(chooseDialog(wrapper).find('input[type="checkbox"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['ATTACHMENT_NOT_AVAILABLE', copy.file.refusals.ATTACHMENT_NOT_AVAILABLE],
    ['TOO_MANY_ATTACHMENTS', copy.file.refusals.TOO_MANY_ATTACHMENTS],
    ['ATTACHMENT_TOO_LARGE', copy.file.refusals.ATTACHMENT_TOO_LARGE],
    ['ATTACHMENT_NOT_FOUND', copy.file.refusals.ATTACHMENT_NOT_FOUND],
  ])('says the refusal %s in the words of a field, not of a message', async (code, words) => {
    const save = vi.fn(() => Promise.resolve<CustomFieldsSaveOutcome>({ ok: false, code, fieldErrors: [] }));
    const { wrapper } = makeFile({ save });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="plans"] [data-part="file-remove"]').trigger('click');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="custom-fields-error"]').text()).toBe(words);
    wrapper.unmount();
  });

  it('says a count or category refusal next to the field', async () => {
    const save = vi.fn(() => Promise.resolve<CustomFieldsSaveOutcome>({ ok: false, code: 'CUSTOM_FIELD_INVALID', fieldErrors: [{ key: 'plans', reason: 'TYPE' }] }));
    const { wrapper } = makeFile({ save });
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="plans"] [data-part="file-remove"]').trigger('click');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-key="plans"] [role="alert"]').text()).toBe(copy.file.reasons.TYPE);
    wrapper.unmount();
  });

  it('leaves every other type as it was: a text field still edits beside a FILE field', async () => {
    const { wrapper, save } = makeFile();
    await wrapper.get('[data-part="edit-custom-fields"]').trigger('click');
    await wrapper.get('[data-key="projectId"] input').setValue('Las Condes');
    await wrapper.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ projectId: 'Las Condes' });
    wrapper.unmount();
  });
});
