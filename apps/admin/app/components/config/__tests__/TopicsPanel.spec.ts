// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import TopicsPanel from '../TopicsPanel.vue';

const topics: Topic[] = [
  { id: 'tp2', name: 'Facturación', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
  { id: 'tp1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
  { id: 'tp3', name: 'Antiguo', archived: true, productId: 'p', parentTopicId: null, depth: 1 },
];
const ok: ConfigOutcome = { ok: true };

function make(list: Topic[] = topics, submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
  const wrapper = mount(TopicsPanel, { props: { productId: 'p', topics: list, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;

describe('the topics of a product', () => {
  it('lists the active ones by name and the archived ones last, marked in words', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Acceso', 'Facturación', 'Antiguo']);
    expect(row(wrapper, 'Antiguo').get('[data-part="state"]').text()).toBe('Archivado');
    expect(row(wrapper, 'Acceso').get('[data-part="state"]').text()).toBe('Activo');
    wrapper.unmount();
  });

  it('offers rename and archive on active topics only: an archived one admits no change', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Acceso').find('[data-part="rename"]').exists()).toBe(true);
    expect(row(wrapper, 'Acceso').find('[data-part="archive"]').exists()).toBe(true);
    expect(row(wrapper, 'Antiguo').find('[data-part="rename"]').exists()).toBe(false);
    expect(row(wrapper, 'Antiguo').find('[data-part="archive"]').exists()).toBe(false);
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
    await row(wrapper, 'Acceso').get('[data-part="rename"]').trigger('click');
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
    await row(wrapper, 'Acceso').get('[data-part="archive"]').trigger('click');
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
    await row(wrapper, name).get('[data-part="rename"]').trigger('click');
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
    await row(refusing.wrapper, 'Acceso').get('[data-part="archive"]').trigger('click');
    const dialog = dialogOf(refusing.wrapper, 'Archivar Acceso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_NOT_FOUND);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    refusing.wrapper.unmount();

    const accepting = make();
    await row(accepting.wrapper, 'Acceso').get('[data-part="archive"]').trigger('click');
    const done = dialogOf(accepting.wrapper, 'Archivar Acceso');
    await done.get('form').trigger('submit');
    await flushPromises();
    expect((done.element as HTMLDialogElement).open).toBe(false);
    accepting.wrapper.unmount();
  });
});
