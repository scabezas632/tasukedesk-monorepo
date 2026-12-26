// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { AutomationRule, CustomField, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import { toasts } from '../../../utils/toasts';
import FormPanel from '../FormPanel.vue';

const copy = es.config.formFields;
const ok: ConfigOutcome = { ok: true };
const project = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const old = aField({ id: 'f3', key: 'legacy', label: 'Sistema antiguo', archived: true });

function make(fields: CustomField[] = [project, platform, old], submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok)), max = 20) {
  const wrapper = mount(FormPanel, { props: { productId: 'p', catalog: aCatalog(fields, [], max), topics: [], submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, key: string) => wrapper.get(`[data-part="field"][data-key="${key}"]`);
/** The details of a field open from the button at the start of its line. */
const open = async (wrapper: W, key: string) => {
  if (!row(wrapper, key).find('[data-part="field-details"]').exists()) await row(wrapper, key).get('[data-part="field-toggle"]').trigger('click');
  return row(wrapper, key);
};
/** ADR-0152 §4: the parts of the page are tabs; «Formulario» is the one open on load. */
const TABS = ['form', 'context', 'archived'] as const;
const goTo = async (wrapper: W, tab: (typeof TABS)[number]) => {
  await wrapper.findAll('[role="tab"]')[TABS.indexOf(tab)]!.trigger('click');
};
/** ADR-0152 §3: the warnings are in one bar, collapsed until asked for. */
const openNotices = async (wrapper: W) => {
  const toggle = wrapper.get('[data-part="notices-toggle"]');
  if (toggle.attributes('aria-expanded') === 'false') await toggle.trigger('click');
};
/** ADR-0152 §8: the glossary of the rules, opened by the toggle of the toolbar. */
const openHelp = async (wrapper: W) => {
  const toggle = wrapper.get('[data-part="rules-help-toggle"]');
  if (toggle.attributes('aria-expanded') === 'false') await toggle.trigger('click');
};
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
const act = async (target: ReturnType<typeof row>, part: string) => {
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the fields of the «Formulario» page (ADR-0118 §2, §9)', () => {
  // ADR-0120 §5 «Unificar»: while its unification runs a field is read only, and once merged it is the organization field, never listed to restore.
  it('shows a field being unified as read only, and leaves a merged one out of the archived fields', async () => {
    const unifying = aField({ id: 'f4', key: 'plan', label: 'Plan', unifyingInto: 'o1' });
    const merged = aField({ id: 'f5', key: 'oldPlan', label: 'Plan viejo', archived: true, mergedInto: 'o2' });
    const { wrapper } = make([project, unifying, old, merged]);
    const target = await open(wrapper, 'plan');
    expect(target.get('[data-part="unifying"]').text()).toBe(copy.unifying);
    expect(target.get('[data-part="edit"]').attributes('disabled')).toBeDefined();
    await target.get('[data-part="row-menu"]').trigger('click');
    expect(target.find('[data-part="archive"]').exists()).toBe(false);
    expect(target.find('[data-part="promote"]').exists()).toBe(false);
    expect((await open(wrapper, 'projectId')).find('[data-part="unifying"]').exists()).toBe(false);
    await goTo(wrapper, 'archived');
    expect(wrapper.get('[data-part="archived-fields"]').text()).not.toContain('Plan viejo');
    expect(wrapper.text()).not.toMatch(/mergedInto|unifyingInto/);
    wrapper.unmount();
  });

  // ADR-0143 §2, §12: a field of files says its count and kinds, adds one without a fill, and warns when a topic's files go over what a ticket may hold.
  describe('fields of files', () => {
    const shots = aField({ id: 'u1', key: 'shots', label: 'Capturas', type: 'FILE', maxFiles: 3, accepts: ['IMAGE', 'PDF'] });
    const plans = aField({ id: 'u2', key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 8 });
    const topic = (id: string): Topic => ({ id, name: id, productId: 'p', parentTopicId: null, depth: 1, archived: false });

    it('says what the customer attaches, with no internal value', async () => {
      const { wrapper } = make([shots, plans]);
      expect((await open(wrapper, 'shots')).get('[data-part="field-sentence"]').text()).toBe('El cliente adjunta hasta 3 imágenes o PDF.');
      expect((await open(wrapper, 'plans')).get('[data-part="field-sentence"]').text()).toBe('El cliente adjunta hasta 8 archivos de cualquier tipo permitido.');
      await openHelp(wrapper);
      expect(wrapper.get('[data-part="rules-help"]').text()).toContain(copy.types.FILE.sentence);
      expect(wrapper.text()).not.toMatch(/\bFILE\b|maxFiles|SPREADSHEET/);
      wrapper.unmount();
    });

    it('warns when the visible files of the topic add up to more than the quota of a ticket, and not otherwise', async () => {
      const wrapper = mount(FormPanel, { props: { productId: 'p', catalog: aCatalog([shots, plans], [{ topicId: 't2', fieldId: 'u2', rule: 'HIDDEN' }]), topics: [topic('t1'), topic('t2')], submit: vi.fn(() => Promise.resolve(ok)) }, attachTo: document.body });
      await openNotices(wrapper);
      expect(wrapper.get('[data-part="file-quota-warning"]').text()).toBe(copy.file.quotaWarning.replace('{quota}', '10'));
      await wrapper.get('[data-topic="t2"]').trigger('click');
      expect(wrapper.find('[data-part="file-quota-warning"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="notices"]').exists()).toBe(false);
      wrapper.unmount();
      const small = make([shots]);
      expect(small.wrapper.find('[data-part="file-quota-warning"]').exists()).toBe(false);
      small.wrapper.unmount();
    });

    it('adds a field of files with its count and categories', async () => {
      const { wrapper, submit } = make([project]);
      await wrapper.get('[data-part="new-field"]').trigger('click');
      const dialog = dialogOf(wrapper, copy.addTitle);
      await dialog.get('[data-part="field-label"] input').setValue('Capturas');
      await dialog.get('[data-part="field-type"] select').setValue('FILE');
      await dialog.get('[data-part="field-max-files"] input').setValue('4');
      await dialog.findAll('[data-part="field-accepts"] input[type="checkbox"]')[0]!.setValue(true);
      await dialog.get('form').trigger('submit');
      await flushPromises();
      expect(submit).toHaveBeenCalledWith({ kind: 'customField.add', productId: 'p', field: expect.objectContaining({ key: 'capturas', type: 'FILE', fill: 'MANUAL', source: 'STATIC', maxFiles: 4, accepts: ['IMAGE'] }) });
      wrapper.unmount();
    });
  });

  it('lists the active fields in form order on one line each, with their details closed, and the archived ones apart', async () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="field"] [data-part="field-name"]').map((n) => n.text())).toEqual(['Obra', 'Plataforma']);
    expect(wrapper.get('ul[aria-label="Campos del formulario"]').findAll('[data-part="field"]')).toHaveLength(2);
    expect(wrapper.find('[data-part="field-details"]').exists()).toBe(false);
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('platform');
    const platformRow = await open(wrapper, 'platform');
    expect(platformRow.get('[data-part="field-sentence"]').text()).toBe(copy.types.SELECT.sentence);
    expect(platformRow.get('[data-part="field-key"]').text()).toBe('Clave para el código: platform');
    await goTo(wrapper, 'archived');
    expect(wrapper.get('[data-part="archived-fields"]').text()).toContain('Sistema antiguo');
    wrapper.unmount();
  });

  it('counts the active fields against the limit, and offers no new field nor a restore at it', async () => {
    const { wrapper } = make([project, platform, old], undefined, 2);
    expect(wrapper.get('[data-part="field-count"]').text()).toBe('2 de 2 campos activos');
    await openNotices(wrapper);
    expect(wrapper.get('[data-part="limit-reached"]').text()).toContain('máximo de 2 campos activos');
    expect(wrapper.get('[data-part="new-field"]').attributes('disabled')).toBeDefined();
    await goTo(wrapper, 'archived');
    expect(wrapper.get('[data-part="restore"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('teaches how to start when there are no fields', () => {
    const { wrapper } = make([]);
    expect(wrapper.text()).toContain(copy.empty.title);
    expect(wrapper.find('[data-part="field"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="field-columns"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('adds a MANUAL list with its options, the key proposed from the name', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="new-field"]').trigger('click');
    const dialog = dialogOf(wrapper, copy.addTitle);
    await dialog.get('[data-part="field-label"] input').setValue('Versión de la app');
    expect((dialog.get('[data-part="field-key"] input').element as HTMLInputElement).value).toBe('versionDeLaApp');
    await dialog.get('[data-part="field-type"] select').setValue('SELECT');
    await dialog.get('[data-part="add-option"]').trigger('click');
    await dialog.get('[data-part="option"] input').setValue('App móvil');
    expect((dialog.findAll('[data-part="option"] input')[1]!.element as HTMLInputElement).value).toBe('app-movil');
    await dialog.get('[data-part="field-default-rule"] select').setValue('HIDDEN');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.add',
      productId: 'p',
      field: { key: 'versionDeLaApp', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', label: 'Versión de la app', help: null, options: [{ label: 'App móvil', value: 'app-movil' }], defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, condition: null },
    });
    wrapper.unmount();
  });

  // ADR-0118 §7, §9: a list of site options is said in words and sent with its fill and source.
  it('says what the customer does with a suggested list of site options, and adds one', async () => {
    const site = aField({ id: 'f5', key: 'obra', label: 'Obra afectada', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' });
    const { wrapper, submit } = make([project, site]);
    expect((await open(wrapper, 'obra')).findAll('[data-part="field-sentence"]').map((n) => n.text())).toEqual([copy.sources.HOST.sentence, copy.fills.SUGGESTED.sentence]);
    await wrapper.get('[data-part="new-field"]').trigger('click');
    const dialog = dialogOf(wrapper, copy.addTitle);
    await dialog.get('[data-part="field-label"] input').setValue('Proyecto');
    await dialog.get('[data-part="field-type"] select').setValue('SELECT');
    await dialog.get('[data-part="field-fill"] select').setValue('SUGGESTED');
    await dialog.get('[data-part="field-source"] select').setValue('HOST');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.add',
      productId: 'p',
      field: { key: 'proyecto', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST', label: 'Proyecto', help: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null },
    });
    wrapper.unmount();
  });

  // ADR-0118 §9: the context fields are listed apart, in «Contexto», and never take a rule or a place in the form.
  it('keeps the context fields out of the form list, edits them from «Contexto» and moves the form fields around them', async () => {
    const plan = aField({ id: 'c1', key: 'plan', label: 'Plan', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
    const { wrapper, submit } = make([project, plan, platform]);
    expect(wrapper.findAll('[data-part="field"] [data-part="field-name"]').map((n) => n.text())).toEqual(['Obra', 'Plataforma']);
    expect(wrapper.get('[data-part="field-count"]').text()).toBe('3 de 20 campos activos');
    await act(row(wrapper, 'platform'), 'move-up');
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.reorder', productId: 'p', fieldIds: ['f2', 'f1', 'c1'] });
    expect(wrapper.find('[data-part="form-context"]').exists()).toBe(false);
    await goTo(wrapper, 'context');
    expect(wrapper.get('[data-part="form-context"] [data-key="plan"]').text()).toContain('Plan');
    expect(wrapper.find('[data-part="field"]').exists()).toBe(false);
    await wrapper.get('[data-part="form-context"] [data-key="plan"] [data-part="edit"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Editar «Plan»');
    expect(dialog.get('[data-part="fixed"]').text()).toContain(copy.trusts.TOKEN.name);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.change', productId: 'p', fieldId: 'c1', field: { label: 'Plan', help: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: false, sharedWithIntegrations: false, condition: null } });
    wrapper.unmount();
  });

  it('edits a field without its key or type, keeping its condition', async () => {
    const dependent = aField({ id: 'f4', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
    const { wrapper, submit } = make([project, platform, dependent]);
    await act(row(wrapper, 'appVersion'), 'edit');
    const dialog = dialogOf(wrapper, 'Editar «Versión»');
    expect(dialog.find('[data-part="field-key"]').exists()).toBe(false);
    expect(dialog.get('[data-part="fixed"]').text()).toContain('appVersion');
    await dialog.get('[data-part="field-label"] input').setValue('Versión de la app');
    await dialog.get('[data-part="field-help"] input').setValue(' La que dice Ajustes ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.change',
      productId: 'p',
      fieldId: 'f4',
      field: { label: 'Versión de la app', help: 'La que dice Ajustes', options: [], defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } },
    });
    wrapper.unmount();
  });

  it('moves a field one place, sending the whole active order', async () => {
    const { wrapper, submit } = make();
    expect(row(wrapper, 'projectId').find('[data-part="move-up"]').exists()).toBe(false);
    await act(row(wrapper, 'platform'), 'move-up');
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.reorder', productId: 'p', fieldIds: ['f2', 'f1'] });
    wrapper.unmount();
  });

  it('archives after saying what happens to values and rules, and names the field that depends on it when refused', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'CUSTOM_FIELD_CONTROLS_OTHERS', dependentFieldId: 'f1' }));
    const { wrapper } = make(undefined, submit);
    await act(row(wrapper, 'platform'), 'archive');
    const dialog = dialogOf(wrapper, 'Archivar «Plataforma»');
    expect(dialog.text()).toContain(copy.archiveText);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.archive', productId: 'p', fieldId: 'f2' });
    expect(dialog.get('[data-part="dependent"]').text()).toBe('«Obra» depende de este campo por su condición.');
    expect(dialog.text()).toContain(es.errors.CUSTOM_FIELD_CONTROLS_OTHERS);
    wrapper.unmount();
  });

  it('restores an archived field', async () => {
    const { wrapper, submit } = make();
    await goTo(wrapper, 'archived');
    await wrapper.get('[data-part="restore"]').trigger('click');
    await dialogOf(wrapper, 'Restaurar «Sistema antiguo»').get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.restore', productId: 'p', fieldId: 'f3' });
    wrapper.unmount();
  });
});

describe('the rules of each topic on the «Formulario» page (ADR-0118 §4-§5, §9)', () => {
  const topics: Topic[] = [
    { id: 'tech', name: 'Incidencia técnica', productId: 'p', parentTopicId: null, depth: 1, archived: false },
    { id: 'tech-app', name: 'App', productId: 'p', parentTopicId: 'tech', depth: 2, archived: false },
    { id: 'old', name: 'Antiguo', productId: 'p', parentTopicId: null, depth: 1, archived: true },
  ];
  const version = aField({ id: 'f4', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
  const catalog = aCatalog([project, platform, version], [{ topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' }]);
  function makeRules(submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
    const wrapper = mount(FormPanel, { props: { productId: 'p', catalog, topics, submit }, attachTo: document.body });
    return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
  }
  const pick = async (wrapper: W, topicId: string) => {
    // A subtopic is in sight once its branch is open.
    if (!wrapper.find(`[data-part="topic-line"][data-topic="${topicId}"]`).exists()) await wrapper.get('[data-part="topic-toggle"]').trigger('click');
    await wrapper.get(`[data-part="topic-line"][data-topic="${topicId}"]`).trigger('click');
  };

  it('lists the active topics after «Formulario base», each with how many fields it shows and requires', async () => {
    const { wrapper } = makeRules();
    expect(wrapper.findAll('[data-part="topic-line"]').map((b) => b.attributes('data-topic'))).toEqual(['', 'tech']);
    expect(wrapper.get('[data-part="topic-line"][data-topic=""]').text()).toContain('Formulario base');
    expect(wrapper.get('[data-part="topic-line"][data-topic="tech"] [data-part="topic-summary"]').text()).toBe('Visibles: 2 · Obligatorios: 1');
    expect(wrapper.get('[data-part="topic-line"][data-topic=""]').attributes('aria-selected')).toBe('true');
    await pick(wrapper, 'tech');
    expect(wrapper.findAll('[data-part="topic-line"]').map((b) => b.attributes('data-topic'))).toEqual(['', 'tech', 'tech-app']);
    wrapper.unmount();
  });

  // ADR-0152 §6: the path of the topic in view heads the rule column and the preview, and the base form has its own name.
  it('names the topic in view by its path in the rule column and the preview, and the base form by its own name', async () => {
    const { wrapper } = makeRules();
    expect(wrapper.get('[data-part="form-preview"]').text()).toContain('Lo que ve el cliente con el tema «Formulario base».');
    await pick(wrapper, 'tech-app');
    expect(wrapper.text()).toContain('Regla en «Incidencia técnica › App»');
    expect(wrapper.get('[data-part="form-preview"]').text()).toContain('con el tema «Incidencia técnica › App».');
    wrapper.unmount();
  });

  it('shows the rule of each field for the topic in view and where it comes from', async () => {
    const { wrapper } = makeRules();
    await pick(wrapper, 'tech-app');
    const rule = row(wrapper, 'projectId').get('[data-part="field-rule"]');
    expect(rule.attributes('data-source')).toBe('INHERITED');
    expect(rule.get('[data-part="rule-source"]').text()).toBe('Heredada de «Incidencia técnica»');
    expect((rule.get('input[data-rule="REQUIRED"]').element as HTMLInputElement).checked).toBe(true);
    expect(rule.get('[data-part="rule-sentence"]').text()).toBe(copy.rules.REQUIRED.sentence);
    expect(rule.attributes('aria-describedby')).toBe(rule.get('[data-part="rule-sentence"]').attributes('id'));
    expect(rule.find('[data-part="inherit"]').exists()).toBe(false);
    expect(row(wrapper, 'platform').get('[data-part="rule-source"]').text()).toBe(copy.ruleSource.DEFAULT);
    wrapper.unmount();
  });

  it('fixes a rule on the topic in view and gives an own rule back to inheritance', async () => {
    const { wrapper, submit } = makeRules();
    await pick(wrapper, 'tech');
    await row(wrapper, 'platform').get('input[data-rule="HIDDEN"]').trigger('change');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'fieldRule.set', productId: 'p', topicId: 'tech', fieldId: 'f2', rule: 'HIDDEN' });
    await row(wrapper, 'projectId').get('[data-part="inherit"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'fieldRule.clear', productId: 'p', topicId: 'tech', fieldId: 'f1' });
    wrapper.unmount();
  });

  it('says a condition on the field it raises and on the field that decides, in their details and as a chip on the line', async () => {
    const { wrapper } = makeRules();
    expect((await open(wrapper, 'appVersion')).get('[data-part="field-condition"]').text()).toBe('Pasa a Obligatorio si «Plataforma» es App móvil.');
    expect((await open(wrapper, 'platform')).get('[data-part="field-controls"]').text()).toBe('Decide sobre «Versión».');
    expect(row(wrapper, 'appVersion').get('[data-chip="logic"]').text()).toBe(copy.chips.conditional);
    expect(row(wrapper, 'platform').get('[data-chip="logic"]').text()).toBe('Controla 1 campo');
    expect(row(wrapper, 'projectId').find('[data-chip="logic"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says a condition on a MULTI_SELECT with «contiene» (Q8)', async () => {
    const modules = aField({ id: 'm1', key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }] });
    const sheet = aField({ id: 'm2', key: 'sheet', label: 'Lámina', defaultRule: 'HIDDEN', condition: { fieldId: 'm1', values: ['planos'], raiseTo: 'REQUIRED' } });
    const { wrapper } = make([modules, sheet]);
    expect((await open(wrapper, 'sheet')).get('[data-part="field-condition"]').text()).toBe('Pasa a Obligatorio si «Módulos» contiene Planos.');
    wrapper.unmount();
  });

  it('defines every rule in a glossary the toolbar opens and closes, and previews the form of the topic in view', async () => {
    const { wrapper } = makeRules();
    const toggle = wrapper.get('[data-part="rules-help-toggle"]');
    expect(toggle.text()).toBe(copy.helpToggle);
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-part="rules-help"]').exists()).toBe(false);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get(`#${toggle.attributes('aria-controls')}`).attributes('data-part')).toBe('rules-help');
    expect(wrapper.get('[data-part="rules-help"]').text()).toContain(copy.glossary.inherited.text);
    expect(wrapper.get('[data-part="rules-help"]').text()).toContain(copy.types.FILE.sentence);
    await toggle.trigger('click');
    expect(wrapper.find('[data-part="rules-help"]').exists()).toBe(false);
    await pick(wrapper, 'tech');
    const preview = wrapper.get('[data-part="form-preview"]');
    expect(preview.findAll('[data-part="preview-field"]').map((f) => f.attributes('data-key'))).toEqual(['projectId', 'platform']);
    expect(preview.get('[data-part="preview-blocked"]').text()).toContain('«Obra»');
    wrapper.unmount();
  });

  it('warns of a list that decides on others and is seen under one topic only', async () => {
    const hidden = { ...platform, defaultRule: 'HIDDEN' as const };
    const wrapper = mount(FormPanel, { props: { productId: 'p', catalog: aCatalog([hidden, version], [{ topicId: 'tech', fieldId: 'f2', rule: 'OPTIONAL' }]), topics, submit: vi.fn() }, attachTo: document.body });
    expect(wrapper.get('[data-part="notices-toggle"]').text()).toContain('1 aviso sobre este formulario');
    expect(wrapper.find('[data-part="subtopic-warning"]').exists()).toBe(false);
    await openNotices(wrapper);
    expect(wrapper.get('[data-part="subtopic-warning"]').text()).toContain('«Plataforma» decide qué otros campos aparecen y solo se ve en «Incidencia técnica»');
    wrapper.unmount();
  });
});

describe('finding a topic on the «Formulario» page', () => {
  const many: Topic[] = [
    { id: 'billing', name: 'Facturación', productId: 'p', parentTopicId: null, depth: 1, archived: false },
    { id: 'billing-pay', name: 'Estados de pago', productId: 'p', parentTopicId: 'billing', depth: 2, archived: false },
    ...Array.from({ length: 9 }, (_, i): Topic => ({ id: `t${i}`, name: `Tema ${i}`, productId: 'p', parentTopicId: null, depth: 1, archived: false })),
  ];
  const mountWith = (topics: Topic[]) => mount(FormPanel, { props: { productId: 'p', catalog: aCatalog([project]), topics, submit: vi.fn() }, attachTo: document.body });
  const shown = (wrapper: ReturnType<typeof mountWith>) => wrapper.findAll('[data-part="topic-line"]').map((b) => b.attributes('data-topic'));

  it('offers no search with ten topics or fewer', () => {
    const wrapper = mountWith(many.slice(0, 10));
    expect(wrapper.find('[data-part="topic-search"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('filters more than ten topics by name, ignoring accents and case, keeping the topics above a match', async () => {
    const wrapper = mountWith(many);
    const search = wrapper.get('[data-part="topic-search"]');
    expect(search.attributes('aria-label')).toBe(es.common.topicTree.search);
    await search.setValue('PAGO');
    expect(shown(wrapper)).toEqual(['billing', 'billing-pay']);
    await search.setValue('facturacion');
    expect(shown(wrapper)).toEqual(['billing']);
    await search.setValue('base');
    expect(shown(wrapper)).toEqual(['']);
    await search.setValue('');
    expect(shown(wrapper)).toHaveLength(11);
    wrapper.unmount();
  });

  it('says so when no topic matches', async () => {
    const wrapper = mountWith(many);
    await wrapper.get('[data-part="topic-search"]').setValue('zzz');
    expect(shown(wrapper)).toEqual([]);
    expect(wrapper.get('[data-part="no-topic-match"]').text()).toBe('Ningún tema coincide con «zzz».');
    wrapper.unmount();
  });
});

// ADR-0145 §4: what the page says about asking the customer of an e-mail for the fields, and the rule it suggests.
describe('asking by e-mail', () => {
  const BILLING = 't1';
  const topics: Topic[] = [
    { id: BILLING, name: 'Cobros', productId: 'p', parentTopicId: null, depth: 1, archived: false },
    { id: 't2', name: 'Otros', productId: 'p', parentTopicId: null, depth: 1, archived: false },
  ];
  const invoice = aField({ id: 'i1', key: 'invoice', label: 'Número de factura', defaultRule: 'HIDDEN' });
  const site = aField({ id: 'i2', key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
  const company = aField({ id: 'i3', key: 'companyId', label: 'Empresa', fill: 'SUGGESTED', defaultRule: 'REQUIRED' });
  const asking: AutomationRule = {
    id: 'r1', productId: 'p', name: 'Pedir datos', enabled: true, position: 0, trigger: { type: 'EVENT', event: 'TOPIC_CHANGED' }, conditions: { all: [], any: [] },
    actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.missingFields}} {{ticket.missingFieldsLink}}' }], stopProcessing: false, version: 1, createdAt: '2026-12-14T12:00:00.000Z', updatedAt: '2026-12-14T12:00:00.000Z',
  };
  const mountWith = (props: { receivesEmail?: boolean; rules?: readonly AutomationRule[] }) =>
    mount(FormPanel, { props: { productId: 'p', catalog: aCatalog([invoice, site, company], [{ topicId: BILLING, fieldId: 'i1', rule: 'REQUIRED' }]), topics, submit: vi.fn(() => Promise.resolve(ok)), ...props }, attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });

  it('says of each field whether it is asked by e-mail, and why not', async () => {
    const wrapper = mountWith({ receivesEmail: true, rules: [] });
    const said = async (key: string) => (await open(wrapper, key)).get('[data-part="field-email"]').text();
    expect([await said('invoice'), await said('projectId'), await said('companyId')]).toEqual([copy.email.fields.ASKED, copy.email.fields.HOST, copy.email.fields.SUGGESTED]);
    wrapper.unmount();
  });

  it('marks the topic no rule asks for and, on it, offers to create the rule without writing anything', async () => {
    const wrapper = mountWith({ receivesEmail: true, rules: [] });
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(false);
    await wrapper.get(`[data-topic="${BILLING}"]`).trigger('click');
    const line = wrapper.get('[data-part="email-suggestion"]');
    expect(line.attributes('role')).toBeUndefined();
    expect(line.text()).toContain(copy.email.suggest.CREATE.replace('{topic}', 'Cobros'));
    expect(line.get('button').text()).toBe(copy.email.create);
    await line.get('button').trigger('click');
    expect(wrapper.emitted('suggest')).toEqual([[BILLING]]);
    expect(wrapper.props('submit')).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('names the rule to edit when one already names the fields but is off', async () => {
    const wrapper = mountWith({ receivesEmail: true, rules: [{ ...asking, enabled: false }] });
    await wrapper.get(`[data-topic="${BILLING}"]`).trigger('click');
    const line = wrapper.get('[data-part="email-suggestion"]');
    expect(line.text()).toContain(copy.email.suggest.OFF.replace('{rule}', 'Pedir datos'));
    expect(line.get('button').text()).toBe(copy.email.edit.replace('{rule}', 'Pedir datos'));
    wrapper.unmount();
  });

  it('suggests the link for a rule that asks without it, and does not say that no rule asks', async () => {
    const wrapper = mountWith({ receivesEmail: true, rules: [{ ...asking, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.missingFields}}' }] }] });
    await wrapper.get(`[data-topic="${BILLING}"]`).trigger('click');
    const line = wrapper.get('[data-part="email-suggestion"]');
    expect(line.text()).toContain(copy.email.suggest.LINK.replace('{rule}', 'Pedir datos'));
    expect(line.get('button').text()).toBe(copy.email.edit.replace('{rule}', 'Pedir datos'));
    wrapper.unmount();
  });

  it('says which rule asks for the missing fields, with a link to it, instead of suggesting one', async () => {
    const wrapper = mountWith({ receivesEmail: true, rules: [asking] });
    await wrapper.get(`[data-topic="${BILLING}"]`).trigger('click');
    expect(wrapper.get('[data-part="email-covered"]').text()).toContain('Si falta un campo obligatorio, se pide por correo con «Pedir datos».');
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toBe('/product/automations?product=p&rule=r1');
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['the rules could not be read', { receivesEmail: true }, true],
    ['the product receives no e-mail', { receivesEmail: false, rules: [] }, false],
    ['it is not known whether it does', {}, false],
  ])('says nothing about asking by e-mail when %s', async (_, props, says) => {
    const wrapper = mountWith(props);
    await wrapper.get(`[data-topic="${BILLING}"]`).trigger('click');
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="email-covered"]').exists()).toBe(false);
    await open(wrapper, 'invoice');
    expect(wrapper.find('[data-part="field-email"]').exists()).toBe(says);
    wrapper.unmount();
  });
});

// ADR-0152 §1, §2, §8: each field on one line under a column header, the details one click away, the rule of the base form shown and locked.
describe('the list of fields of the «Formulario» page (ADR-0152 §1, §2, §8)', () => {
  const topics: Topic[] = [
    { id: 'tech', name: 'Incidencia técnica', productId: 'p', parentTopicId: null, depth: 1, archived: false },
    { id: 'tech-app', name: 'App', productId: 'p', parentTopicId: 'tech', depth: 2, archived: false },
  ];
  const version = aField({ id: 'f4', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
  // «Plataforma» decides on «Versión» and is seen under «Incidencia técnica» only: a subtopic in disguise.
  const hiddenPlatform = { ...platform, defaultRule: 'HIDDEN' as const };
  const catalog = aCatalog([project, hiddenPlatform, version], [{ topicId: 'tech', fieldId: 'f2', rule: 'OPTIONAL' }]);
  const makeList = (extra: Record<string, unknown> = {}) => mount(FormPanel, { props: { productId: 'p', catalog, topics, submit: vi.fn(() => Promise.resolve(ok)), ...extra }, attachTo: document.body });

  it('shows the rule of the base form as its default, disabled, under a column header for it, with the base note right before the header', () => {
    const wrapper = makeList();
    const header = wrapper.get('[data-part="field-columns"]');
    expect(header.text()).toContain(copy.columns.field);
    expect(header.text()).toContain(copy.columns.ruleBase);
    expect(wrapper.get('[data-part="base-note"]').text()).toBe(copy.baseNote);
    expect(wrapper.get('[data-part="base-note"]').element.nextElementSibling?.firstElementChild).toBe(header.element);
    expect(header.element.nextElementSibling).toBe(wrapper.get('ul[aria-label="Campos del formulario"]').element);
    const rule = row(wrapper, 'appVersion').get('[data-part="field-rule"]');
    expect(rule.attributes('disabled')).toBeDefined();
    expect((rule.get('input[data-rule="HIDDEN"]').element as HTMLInputElement).checked).toBe(true);
    expect(rule.get('[data-part="rule-source"]').text()).toBe(copy.ruleSource.DEFAULT);
    wrapper.unmount();
  });

  it('heads the rule column with the path of the topic in view, and drops the base note', async () => {
    const wrapper = makeList();
    await wrapper.get('[data-part="topic-line"][data-topic="tech"]').trigger('click');
    expect(wrapper.get('[data-part="field-columns"]').text()).toContain('Regla en «Incidencia técnica»');
    expect(wrapper.find('[data-part="base-note"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the details of one field at a time, from the button of its line', async () => {
    const wrapper = makeList();
    const toggle = (key: string) => row(wrapper, key).get('[data-part="field-toggle"]');
    expect(toggle('projectId').attributes('aria-expanded')).toBe('false');
    await toggle('projectId').trigger('click');
    expect(toggle('projectId').attributes('aria-expanded')).toBe('true');
    expect(row(wrapper, 'projectId').find('[data-part="field-details"]').exists()).toBe(true);
    await toggle('platform').trigger('click');
    expect(toggle('projectId').attributes('aria-expanded')).toBe('false');
    expect(toggle('platform').attributes('aria-expanded')).toBe('true');
    await toggle('platform').trigger('click');
    expect(wrapper.find('[data-part="field-details"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('locks every rule while one change is saved, and says a refusal in a toast', async () => {
    let finish: (outcome: ConfigOutcome) => void = () => undefined;
    const submit = vi.fn(() => new Promise<ConfigOutcome>((resolve) => (finish = resolve)));
    const wrapper = makeList({ submit });
    await wrapper.get('[data-part="topic-line"][data-topic="tech"]').trigger('click');
    await row(wrapper, 'projectId').get('input[data-rule="REQUIRED"]').trigger('change');
    expect(wrapper.findAll('[data-part="field-rule"]').every((rule) => rule.attributes('disabled') !== undefined)).toBe(true);
    toasts.value = [];
    finish({ ok: false, code: 'CUSTOM_FIELD_CONTROLS_OTHERS' });
    await flushPromises();
    expect(wrapper.findAll('[data-part="field-rule"]').some((rule) => rule.attributes('disabled') !== undefined)).toBe(false);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    wrapper.unmount();
  });

  it('opens the details of a field on demand, for the notices that point at it', async () => {
    const wrapper = makeList();
    (wrapper.vm as unknown as { openField: (fieldId: string) => void }).openField('f2');
    await flushPromises();
    expect(row(wrapper, 'platform').get('[data-part="field-toggle"]').attributes('aria-expanded')).toBe('true');
    expect(row(wrapper, 'projectId').find('[data-part="field-details"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('flags a field with a warning of subtopic with a chip, and says the warning in its details', async () => {
    const wrapper = makeList();
    expect(row(wrapper, 'platform').get('[data-chip="warning"]').text()).toBe(copy.chips.warning);
    expect(row(wrapper, 'projectId').find('[data-chip="warning"]').exists()).toBe(false);
    expect((await open(wrapper, 'platform')).get('[data-part="field-warning"]').text()).toContain('«Plataforma» decide qué otros campos aparecen y solo se ve en «Incidencia técnica»');
    wrapper.unmount();
  });
});

// ADR-0152 §3-§5, §9: the tabs, the one bar of notices, the e-mail line and the order of the page.
describe('the structure of the «Formulario» page (ADR-0152 §3-§5, §9)', () => {
  const topics: Topic[] = [{ id: 'tech', name: 'Incidencia técnica', productId: 'p', parentTopicId: null, depth: 1, archived: false }];
  const version = aField({ id: 'f4', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
  const hiddenPlatform = { ...platform, defaultRule: 'HIDDEN' as const };
  const company = aField({ id: 'c1', key: 'companyId', label: 'Empresa', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
  const asking: AutomationRule = {
    id: 'r1', productId: 'p', name: 'Pedir datos', enabled: true, position: 0, trigger: { type: 'EVENT', event: 'TOPIC_CHANGED' }, conditions: { all: [], any: [] },
    actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.missingFields}} {{ticket.missingFieldsLink}}' }], stopProcessing: false, version: 1, createdAt: '2026-12-14T12:00:00.000Z', updatedAt: '2026-12-14T12:00:00.000Z',
  };
  const catalog = aCatalog([project, hiddenPlatform, version, company, old], [{ topicId: 'tech', fieldId: 'f2', rule: 'OPTIONAL' }, { topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' }]);
  const makePage = (extra: Record<string, unknown> = {}) =>
    mount(FormPanel, { props: { productId: 'p', catalog, topics, submit: vi.fn(() => Promise.resolve(ok)), ...extra }, attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });

  it('groups the page into «Formulario», «Contexto» and «Archivados» tabs with their counts, and shows one part at a time', async () => {
    const wrapper = makePage();
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.text())).toEqual(['Formulario (3)', 'Contexto (1)', 'Archivados (1)']);
    expect(tabs.map((tab) => tab.attributes('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(wrapper.find('[data-part="field-count"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="form-context"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="archived-fields"]').exists()).toBe(false);
    await goTo(wrapper, 'context');
    expect(wrapper.findAll('[role="tab"]')[1]!.attributes('aria-selected')).toBe('true');
    expect(wrapper.find('[data-part="field-count"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="form-context"]').text()).toContain('Empresa');
    await goTo(wrapper, 'archived');
    expect(wrapper.get('[data-part="archived-fields"]').text()).toContain('Sistema antiguo');
    expect(wrapper.find('[data-part="form-context"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps «Agregar campo» available on every tab, as the page action', async () => {
    const wrapper = makePage();
    for (const tab of TABS) {
      await goTo(wrapper, tab);
      expect(wrapper.find('[data-part="new-field"]').exists()).toBe(true);
    }
    await wrapper.get('[data-part="new-field"]').trigger('click');
    expect(dialogOf(wrapper, copy.addTitle).exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the preview outside the tabs, and says there is nothing archived', async () => {
    const wrapper = mount(FormPanel, { props: { productId: 'p', catalog: aCatalog([project]), topics: [], submit: vi.fn() }, attachTo: document.body });
    await goTo(wrapper, 'archived');
    expect(wrapper.get('[role="tabpanel"]').text()).toContain(copy.archivedEmpty);
    expect(wrapper.find('[data-part="form-preview"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('opens the field a notice points at: from «Ver el campo» and from another tab', async () => {
    const wrapper = makePage();
    await openNotices(wrapper);
    await wrapper.get('[data-part="subtopic-warning"] button').trigger('click');
    expect(row(wrapper, 'platform').get('[data-part="field-toggle"]').attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-part="notices-toggle"]').attributes('aria-expanded')).toBe('false');
    await goTo(wrapper, 'context');
    (wrapper.vm as unknown as { openField: (fieldId: string) => void }).openField('f1');
    await flushPromises();
    expect(wrapper.findAll('[role="tab"]')[0]!.attributes('aria-selected')).toBe('true');
    expect(row(wrapper, 'projectId').get('[data-part="field-toggle"]').attributes('aria-expanded')).toBe('true');
    wrapper.unmount();
  });

  it('keeps the e-mail suggestion out of the bar of notices', async () => {
    const wrapper = makePage({ receivesEmail: true, rules: [] });
    await wrapper.get('[data-topic="tech"]').trigger('click');
    await openNotices(wrapper);
    expect(wrapper.get('[data-part="notices-toggle"]').text()).toContain('1 aviso sobre este formulario');
    expect(wrapper.get('[data-part="notices"]').find('[data-part="email-suggestion"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('lays out the toolbar, the notices, the topic line, the column header and the list in that order, with nothing between the header and the list', async () => {
    const wrapper = makePage({ receivesEmail: true, rules: [asking] });
    await wrapper.get('[data-topic="tech"]').trigger('click');
    await openHelp(wrapper);
    const order = ['field-count', 'rules-help-toggle', 'rules-help', 'notices', 'email-covered', 'field-columns'].map((part) => wrapper.get(`[data-part="${part}"]`).element);
    order.forEach((element, index) => {
      const next = order[index + 1];
      if (next !== undefined) expect(element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING, `part ${index}`).toBeTruthy();
    });
    expect(wrapper.get('[data-part="field-columns"]').element.nextElementSibling).toBe(wrapper.get('ul[aria-label="Campos del formulario"]').element);
    wrapper.unmount();
  });

  it('puts the base note, not the e-mail line, above the columns of the base form', () => {
    const wrapper = makePage({ receivesEmail: true, rules: [] });
    expect(wrapper.find('[data-part="base-note"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="email-covered"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows no bar of notices when nothing is wrong', () => {
    const wrapper = mount(FormPanel, { props: { productId: 'p', catalog: aCatalog([project, platform]), topics: [], submit: vi.fn() }, attachTo: document.body });
    expect(wrapper.find('[data-part="notices"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('adds a field from the split button: new from its main part, one of the organization from its menu', async () => {
    const wrapper = makePage({ organizationFields: { maxActiveFields: 30, fields: [] } });
    await wrapper.get('[data-part="add-menu"]').trigger('click');
    expect(wrapper.get('[data-part="add-organization-field"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="add-new"]').trigger('click');
    expect(dialogOf(wrapper, copy.addTitle)).toBeDefined();
    wrapper.unmount();
  });
});
