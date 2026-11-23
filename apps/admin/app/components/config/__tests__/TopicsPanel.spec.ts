// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Topic, TopicUsages } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import TopicsPanel from '../TopicsPanel.vue';

const topics: Topic[] = [
  { id: 'tp2', name: 'Facturación', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
  { id: 'tp1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
  { id: 'tp3', name: 'Antiguo', archived: true, productId: 'p', parentTopicId: null, depth: 1 },
];
const ok: ConfigOutcome = { ok: true };

const usagesOf = (topicId: string, tickets = 0): TopicUsages => ({
  topicId,
  productId: 'p',
  tickets: { count: tickets, capped: false },
  children: [],
  cannedResponses: [],
  personalCannedResponses: 0,
  automationRules: [],
  excludedFromSatisfactionSurvey: false,
});

function make(list: Topic[] = topics, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok)), loadUsages = vi.fn((topicId: string) => Promise.resolve(usagesOf(topicId)))) {
  const wrapper = mount(TopicsPanel, { props: { productId: 'p', topics: list, submit, loadUsages }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
type Row = ReturnType<typeof row>;
/** Presses an action of a row: the one in sight directly, any other through the row's "more actions" menu. The dialog it opens is there once the menu gives the focus back. */
const act = async (target: Row, part: string) => {
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const menuItems = async (target: Row) => {
  await target.get('[data-part="row-menu"]').trigger('click');
  return target.findAll('[data-part="menu-panel"] button').map((button) => button.attributes('data-part'));
};

describe('the topics of a product', () => {
  it('lists the active ones by name and the archived ones last, marked in words', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Acceso', 'Facturación', 'Antiguo']);
    expect(row(wrapper, 'Antiguo').get('[data-part="state"]').text()).toBe('Archivado');
    expect(row(wrapper, 'Acceso').get('[data-part="state"]').text()).toBe('Activo');
    wrapper.unmount();
  });

  it('keeps adding a subtopic in sight on an active topic and puts rename, move, archive and delete (last) in a menu named for it; an archived one comes back (restore) or is deleted', async () => {
    const { wrapper } = make();
    const parts = (name: string) => row(wrapper, name).findAll('button').map((button) => button.attributes('data-part'));
    expect(parts('Acceso')).toEqual(['add-child', 'row-menu']);
    expect(row(wrapper, 'Acceso').get('[data-part="row-menu"]').attributes('aria-label')).toBe('Más acciones de Acceso');
    expect(await menuItems(row(wrapper, 'Acceso'))).toEqual(['rename', 'move', 'archive', 'delete']);
    expect(parts('Antiguo')).toEqual(['restore', 'delete']);
    wrapper.unmount();
  });

  it('teaches how to start when there are no topics', () => {
    const { wrapper } = make([]);
    expect(wrapper.text()).toContain(es.config.topics.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Acceso').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Tema', 'Estado', 'Acciones']);
    wrapper.unmount();
  });
});

describe('adding a topic', () => {
  const open = async (wrapper: W) => {
    await wrapper.get('[data-part="new-topic"]').trigger('click');
    return dialogOf(wrapper, 'Nuevo tema');
  };

  it('sends the name trimmed and closes', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('  Pagos ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.add', productId: 'p', name: 'Pagos' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('refuses a blank name and a name over 100 characters before asking, and says why', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('   ');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.empty);
    await dialog.get('input').setValue('x'.repeat(101));
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.tooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('stays open and says the name is taken when the API says so', async () => {
    const { wrapper } = make(topics, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_NAME_TAKEN' })));
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('Acceso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_NAME_TAKEN);
    wrapper.unmount();
  });
});

describe('renaming and archiving a topic', () => {
  it('renames from the current name', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'Acceso'), 'rename');
    const dialog = dialogOf(wrapper, 'Renombrar Acceso');
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Acceso');
    await dialog.get('input').setValue('Ingreso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.rename', topicId: 'tp1', name: 'Ingreso' });
    wrapper.unmount();
  });

  it('archives only after saying what it means', async () => {
    const { wrapper, submit } = make();
    await act(row(wrapper, 'Acceso'), 'archive');
    const dialog = dialogOf(wrapper, 'Archivar Acceso');
    expect(dialog.text()).toContain(es.config.topics.archiveText);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.archive', topicId: 'tp1' });
    wrapper.unmount();
  });
});

// F75: the refusal paths of renaming and archiving.
describe('renaming a topic that cannot be renamed', () => {
  const openRename = async (wrapper: W, name = 'Acceso') => {
    await act(row(wrapper, name), 'rename');
    return dialogOf(wrapper, `Renombrar ${name}`);
  };

  it('stays open with what was typed and says why when the API refuses (a name that is taken)', async () => {
    const { wrapper } = make(topics, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_NAME_TAKEN' })));
    const dialog = await openRename(wrapper);
    await dialog.get('input').setValue('Facturación');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_NAME_TAKEN);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Facturación');
    wrapper.unmount();
  });

  it('says the topic was archived meanwhile when the API says so', async () => {
    const { wrapper } = make(topics, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_ARCHIVED' })));
    const dialog = await openRename(wrapper);
    await dialog.get('input').setValue('Ingreso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_ARCHIVED);
    wrapper.unmount();
  });

  it('refuses a blank name and a name over 100 characters before asking', async () => {
    const { wrapper, submit } = make();
    const dialog = await openRename(wrapper);
    await dialog.get('input').setValue('  ');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.empty);
    await dialog.get('input').setValue('x'.repeat(101));
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.tooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('closes without asking when the name did not change, and closes when the API accepts', async () => {
    const { wrapper, submit } = make();
    let dialog = await openRename(wrapper);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    dialog = await openRename(wrapper);
    await dialog.get('input').setValue('Ingreso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledOnce();
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('does not carry the refusal of one topic into the dialog of another', async () => {
    const { wrapper } = make(topics, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_NAME_TAKEN' })));
    let dialog = await openRename(wrapper);
    await dialog.get('input').setValue('Facturación');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await openRename(wrapper, 'Facturación');
    expect(dialog.find('[data-part="error"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('archiving a topic that cannot be archived', () => {
  it('stays open and says why when the API refuses, and closes when it accepts', async () => {
    const refusing = make(topics, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_NOT_FOUND' })));
    await act(row(refusing.wrapper, 'Acceso'), 'archive');
    const dialog = dialogOf(refusing.wrapper, 'Archivar Acceso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_NOT_FOUND);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    refusing.wrapper.unmount();

    const accepting = make();
    await act(row(accepting.wrapper, 'Acceso'), 'archive');
    const done = dialogOf(accepting.wrapper, 'Archivar Acceso');
    await done.get('form').trigger('submit');
    await flushPromises();
    expect((done.element as HTMLDialogElement).open).toBe(false);
    accepting.wrapper.unmount();
  });
});

// ADR-0042: the topics of a product are a tree of up to three levels, two recommended.
describe('the tree of topics', () => {
  const tree: Topic[] = [
    { id: 'web', name: 'Portal Web', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
    { id: 'login', name: 'Problema de Login', archived: false, productId: 'p', parentTopicId: 'mobile', depth: 2 },
    { id: 'android', name: 'Android', archived: false, productId: 'p', parentTopicId: 'login', depth: 3 },
    { id: 'mobile', name: 'Aplicación Mobile', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
    { id: 'pay', name: 'Pagos', archived: true, productId: 'p', parentTopicId: 'mobile', depth: 2 },
  ];
  const names = (wrapper: W) => wrapper.findAll('tbody [data-part="name"]').map((n) => n.text());

  it('says the recommendation of two levels where the topics are configured', () => {
    const { wrapper } = make(tree);
    expect(wrapper.get('[data-part="recommendation"]').text()).toBe(es.config.topics.recommendation);
    wrapper.unmount();
  });

  it('shows each topic under its parent, indented by its level, with its whole path for assistive technology', () => {
    const { wrapper } = make(tree);
    expect(names(wrapper)).toEqual(['Aplicación Mobile', 'Problema de Login', 'Android', 'Pagos', 'Portal Web']);
    expect(row(wrapper, 'Android').get('[data-part="topic"]').attributes('data-depth')).toBe('3');
    expect(row(wrapper, 'Android').get('[data-part="path"]').text()).toBe('Aplicación Mobile › Problema de Login › Android');
    expect(row(wrapper, 'Android').get('[data-part="path"]').classes()).toContain('sr-only');
    wrapper.unmount();
  });

  it('does not offer a subtopic under a third-level topic: a fourth level does not exist', () => {
    const { wrapper } = make(tree);
    expect(row(wrapper, 'Android').find('[data-part="add-child"]').exists()).toBe(false);
    expect(row(wrapper, 'Problema de Login').find('[data-part="add-child"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps renaming in sight on a third-level topic, where there is no subtopic to add', async () => {
    const { wrapper } = make(tree);
    expect(row(wrapper, 'Android').findAll('button').map((button) => button.attributes('data-part'))).toEqual(['rename', 'row-menu']);
    expect(await menuItems(row(wrapper, 'Android'))).toEqual(['move', 'archive', 'delete']);
    wrapper.unmount();
  });

  it('adds a subtopic under its parent, and warns that a third level is beyond the recommendation', async () => {
    const { wrapper, submit } = make(tree);
    await act(row(wrapper, 'Aplicación Mobile'), 'add-child');
    let dialog = dialogOf(wrapper, 'Nuevo subtema de Aplicación Mobile');
    expect(dialog.find('[data-part="third-level"]').exists()).toBe(false);
    await dialog.get('input').setValue(' Pagos con tarjeta ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.add', productId: 'p', name: 'Pagos con tarjeta', parentTopicId: 'mobile' });

    await act(row(wrapper, 'Problema de Login'), 'add-child');
    dialog = dialogOf(wrapper, 'Nuevo subtema de Problema de Login');
    expect(dialog.get('[data-part="third-level"]').text()).toBe(es.config.topics.thirdLevel);
    wrapper.unmount();
  });

  it('moves a topic under one of the parents that keep three levels, or to the root', async () => {
    const { wrapper, submit } = make(tree);
    await act(row(wrapper, 'Problema de Login'), 'move');
    const dialog = dialogOf(wrapper, 'Mover Problema de Login');
    const options = dialog.findAll('option').map((option) => [option.attributes('value'), option.text()]);
    expect(options).toEqual([['', es.config.topics.moveRoot], ['web', 'Portal Web']]);
    await dialog.get('select').setValue('web');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.move', topicId: 'login', parentTopicId: 'web' });

    await act(row(wrapper, 'Android'), 'move');
    const toRoot = dialogOf(wrapper, 'Mover Android');
    await toRoot.get('select').setValue('');
    await toRoot.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'topic.move', topicId: 'android', parentTopicId: null });
    wrapper.unmount();
  });

  it('does not offer the root to a topic that is already one, and says when there is nowhere to go', async () => {
    const { wrapper, submit } = make(tree);
    await act(row(wrapper, 'Aplicación Mobile'), 'move');
    const dialog = dialogOf(wrapper, 'Mover Aplicación Mobile');
    expect(dialog.find('select').exists()).toBe(false);
    expect(dialog.text()).toContain(es.config.topics.moveNowhere);
    expect(dialog.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await dialog.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows the impact before archiving a topic with active subtopics, and does not send it', async () => {
    const { wrapper, submit } = make(tree);
    await act(row(wrapper, 'Problema de Login'), 'archive');
    const dialog = dialogOf(wrapper, 'Archivar Problema de Login');
    expect(dialog.get('[data-part="active-children"]').text()).toBe(es.config.topics.activeChildren.replace('{count}', '1'));
    expect(dialog.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await dialog.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says why the API refused to archive (a subtopic became active meanwhile)', async () => {
    const { wrapper } = make(tree, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_HAS_ACTIVE_CHILDREN' })));
    await act(row(wrapper, 'Android'), 'archive');
    const dialog = dialogOf(wrapper, 'Archivar Android');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_HAS_ACTIVE_CHILDREN);
    wrapper.unmount();
  });

  it('restores an archived topic after asking, and says why when its parent is archived', async () => {
    const { wrapper, submit } = make(tree, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_PARENT_ARCHIVED' })));
    await act(row(wrapper, 'Pagos'), 'restore');
    const dialog = dialogOf(wrapper, 'Restaurar Pagos');
    expect(dialog.text()).toContain(es.config.topics.restoreText);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.restore', topicId: 'pay' });
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_PARENT_ARCHIVED);
    wrapper.unmount();
  });
});

// Product decision (2026-10-09): a name is measured in characters; a browser's maxlength counts UTF-16 units and would cut 100 characters outside the BMP at 50.
describe('the name field', () => {
  it('has no maxlength: the length is checked in characters before asking', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="new-topic"]').trigger('click');
    expect(dialogOf(wrapper, 'Nuevo tema').get('input').attributes('maxlength')).toBeUndefined();
    wrapper.unmount();
  });
});

describe('deleting a topic (ADR-0115 §2)', () => {
  it('opens the deletion of an active or archived topic, which reads where it is used', async () => {
    const loadUsages = vi.fn((topicId: string) => Promise.resolve(usagesOf(topicId)));
    const { wrapper } = make(topics, undefined, loadUsages);
    await act(row(wrapper, 'Antiguo'), 'delete');
    expect(loadUsages).toHaveBeenCalledWith('tp3');
    expect(dialogOf(wrapper, 'Eliminar Antiguo').find('[data-part="topic-delete"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('goes on to archive an active topic that tickets have', async () => {
    const { wrapper } = make(topics, undefined, vi.fn((topicId: string) => Promise.resolve(usagesOf(topicId, 2))));
    await act(row(wrapper, 'Acceso'), 'delete');
    await dialogOf(wrapper, 'Eliminar Acceso').get('[data-part="archive"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="topic-delete"]').exists()).toBe(false);
    expect(dialogOf(wrapper, 'Archivar Acceso').element.open).toBe(true);
    wrapper.unmount();
  });
});

// ADR-0118 §9: the field rules each topic fixes are read here and changed on «Formulario».
describe('the field rules of each topic', () => {
  const catalog = {
    productId: 'p',
    maxActiveFields: 20,
    fields: [
      { id: 'f1', key: 'projectId', label: 'Obra', help: null, type: 'TEXT' as const, fill: 'MANUAL' as const, source: 'STATIC' as const, trust: null, options: [], defaultRule: 'OPTIONAL' as const, visibleToCustomer: true, sharedWithIntegrations: false, condition: null, archived: false, scope: 'PRODUCT' as const },
      { id: 'f2', key: 'old', label: 'Viejo', help: null, type: 'TEXT' as const, fill: 'MANUAL' as const, source: 'STATIC' as const, trust: null, options: [], defaultRule: 'OPTIONAL' as const, visibleToCustomer: true, sharedWithIntegrations: false, condition: null, archived: true, scope: 'PRODUCT' as const },
    ],
    topicRules: [{ topicId: 'tp1', fieldId: 'f1', rule: 'REQUIRED' as const }, { topicId: 'tp1', fieldId: 'f2', rule: 'HIDDEN' as const }],
  };
  const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
  const mountWith = () => mount(TopicsPanel, { props: { productId: 'p', topics, submit: vi.fn(), loadUsages: vi.fn(), fieldCatalog: catalog }, attachTo: document.body, global: { stubs: { NuxtLink } } });

  it('says under each topic the rules it fixes for active fields, read-only, and links to «Formulario»', () => {
    const wrapper = mountWith();
    const rows = wrapper.findAll('tbody tr');
    const access = rows.find((row) => row.text().includes('Acceso'))!;
    expect(access.get('[data-part="topic-field-rules"]').text()).toBe('Campos: Obra (Obligatorio)');
    expect(rows.find((row) => row.text().includes('Facturación'))!.find('[data-part="topic-field-rules"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="form-notice"] a').attributes('href')).toBe('/product/form');
    expect(wrapper.get('[data-part="form-notice"]').text()).toContain(es.config.topics.formNotice);
    wrapper.unmount();
  });

  it('says nothing of fields when the product has none', () => {
    const wrapper = make();
    expect(wrapper.wrapper.find('[data-part="form-notice"]').exists()).toBe(false);
    expect(wrapper.wrapper.find('[data-part="topic-field-rules"]').exists()).toBe(false);
    wrapper.wrapper.unmount();
  });
});
