// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Topic, TopicUsages } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import TopicDeleteDialog from '../TopicDeleteDialog.vue';

const topic: Topic = { id: 'tp1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 };
const unused: TopicUsages = {
  topicId: 'tp1',
  productId: 'p',
  tickets: { count: 0, capped: false },
  children: [],
  cannedResponses: [],
  personalCannedResponses: 0,
  automationRules: [],
  excludedFromSatisfactionSurvey: false,
};

function make(usages: Partial<TopicUsages> = {}, options: { topic?: Topic; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; load?: () => Promise<TopicUsages> } = {}) {
  const loadUsages = vi.fn(options.load ?? (() => Promise.resolve({ ...unused, ...usages })));
  const submit = vi.fn(options.submit ?? (() => Promise.resolve<ConfigOutcome>({ ok: true })));
  const wrapper = mount(TopicDeleteDialog, { props: { topic: options.topic ?? topic, loadUsages, submit }, attachTo: document.body });
  return { wrapper, loadUsages, submit };
}
const parts = (wrapper: ReturnType<typeof make>['wrapper']) => wrapper.findAll('.dialog__foot button').map((button) => button.attributes('data-part'));

describe('deleting a topic', () => {
  it('reads where the topic is used when it opens', async () => {
    const { wrapper, loadUsages } = make();
    expect(wrapper.find('[data-part="usages-loading"]').exists()).toBe(true);
    await flushPromises();
    expect(loadUsages).toHaveBeenCalledWith('tp1');
    expect(wrapper.find('[data-part="usages-loading"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('deletes a topic used nowhere after asking, and closes', async () => {
    const { wrapper, submit } = make();
    await flushPromises();
    expect(wrapper.get('[data-part="usage-none"]').text()).toBe(es.config.topics.deleteDialog.unused);
    expect(parts(wrapper)).toEqual(['cancel', 'submit']);
    await wrapper.get('[data-part="submit"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'topic.delete', topicId: 'tp1' });
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('lists the quick replies and rules that name it, and warns that those rules will be paused', async () => {
    const { wrapper } = make({
      cannedResponses: [{ id: 'c1', title: 'Restablecer clave', scope: 'PRODUCT' }],
      personalCannedResponses: 2,
      automationRules: [
        { id: 'r1', name: 'Urgentes de acceso', enabled: true, byCondition: true, byAction: false },
        { id: 'r2', name: 'Mover a acceso', enabled: false, byCondition: true, byAction: true },
      ],
      excludedFromSatisfactionSurvey: true,
    });
    await flushPromises();
    expect(wrapper.findAll('[data-part="usage-canned"] li').map((item) => item.text())).toEqual(['Restablecer clave']);
    expect(wrapper.get('[data-part="usage-personal"]').text()).toBe('2 respuestas rápidas personales');
    expect(wrapper.findAll('[data-part="usage-rule"]').map((item) => item.text())).toEqual(['Urgentes de acceso (condición)', 'Mover a acceso (condición y acción)']);
    expect(wrapper.get('[data-part="usage-survey"]').text()).toBe(es.config.topics.deleteDialog.survey);
    expect(wrapper.get('[data-part="rules-paused"]').text()).toBe(es.config.topics.deleteDialog.rulesPaused);
    expect(parts(wrapper)).toEqual(['cancel', 'submit']);
    wrapper.unmount();
  });

  it('lists the aliases of product groups that are removed with it and pauses the rules that name them (ADR-0116 §10, §14)', async () => {
    const { wrapper } = make({
      groupAliases: [
        { groupId: 'g1', groupName: 'Suite', aliasId: 'a1', label: 'Anomalía en el sistema' },
        { groupId: 'g2', groupName: 'Portal', aliasId: 'a2', label: 'Accesos' },
      ],
      automationRules: [{ id: 'r1', name: 'Anomalías urgentes', byCondition: true, byAction: false, enabled: true }],
    });
    await flushPromises();
    expect(wrapper.find('[data-part="usage-none"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="usage-group-alias"]').map((item) => item.text())).toEqual(['«Anomalía en el sistema», del grupo Suite', '«Accesos», del grupo Portal']);
    expect(wrapper.findAll('[data-part="usage-rule"]').map((item) => item.text())).toEqual(['Anomalías urgentes (condición)']);
    expect(wrapper.get('[data-part="rules-paused"]').text()).toBe(es.config.topics.deleteDialog.rulesPaused);
    wrapper.unmount();
  });

  it('only closes, or archives an active topic, when tickets have it', async () => {
    const { wrapper, submit } = make({ tickets: { count: 3, capped: false } });
    await flushPromises();
    expect(wrapper.get('[data-part="usage-tickets"]').text()).toBe('Lo tienen 3 tickets. Un tema con tickets no se elimina: archívalo para dejar de ofrecerlo.');
    expect(parts(wrapper)).toEqual(['done', 'archive']);
    await wrapper.get('[data-part="archive"]').trigger('click');
    expect(wrapper.emitted('archive')).toEqual([[topic]]);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says when there are more tickets than it counted', async () => {
    const { wrapper } = make({ tickets: { count: 1000, capped: true } });
    await flushPromises();
    expect(wrapper.get('[data-part="usage-tickets"]').text()).toContain('Lo tienen más de 1000 tickets.');
    wrapper.unmount();
  });

  it('only closes when an archived topic has subtopics', async () => {
    const { wrapper } = make({ children: [{ id: 'tp2', name: 'Clave', archived: true }] }, { topic: { ...topic, archived: true } });
    await flushPromises();
    expect(wrapper.get('[data-part="usage-children"]').text()).toBe('Tiene subtemas: Clave. Elimínalos o muévelos antes.');
    expect(parts(wrapper)).toEqual(['done']);
    wrapper.unmount();
  });

  it('stays open and says why when the API refuses', async () => {
    const { wrapper } = make({}, { submit: () => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_HAS_TICKETS' }) });
    await flushPromises();
    await wrapper.get('[data-part="submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_HAS_TICKETS);
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });

  it('says it could not read the uses and offers nothing to delete', async () => {
    const { wrapper } = make({}, { load: () => Promise.reject(Object.assign(new Error('x'), { data: { code: 'TOPIC_NOT_FOUND' } })) });
    await flushPromises();
    expect(wrapper.get('[data-part="usages-error"]').text()).toBe(es.errors.TOPIC_NOT_FOUND);
    expect(parts(wrapper)).toEqual(['done']);
    wrapper.unmount();
  });

  it('shows only the uses of the latest topic when two readings answer out of order', async () => {
    const answers = new Map<string, (usages: TopicUsages) => void>();
    const loadUsages = vi.fn((topicId: string) => new Promise<TopicUsages>((resolve) => answers.set(topicId, resolve)));
    const later: Topic = { ...topic, id: 'tp2', name: 'Facturas' };
    const wrapper = mount(TopicDeleteDialog, { props: { topic, loadUsages, submit: vi.fn() }, attachTo: document.body });
    await wrapper.setProps({ topic: later });
    answers.get('tp2')!({ ...unused, topicId: 'tp2' });
    await flushPromises();
    answers.get('tp1')!({ ...unused, tickets: { count: 3, capped: false } });
    await flushPromises();
    expect(wrapper.find('[data-part="usage-tickets"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="usage-none"]').text()).toBe(es.config.topics.deleteDialog.unused);
    expect(parts(wrapper)).toEqual(['cancel', 'submit']);
    wrapper.unmount();
  });

  it('drops a failed reading of an earlier topic that answers after the latest one', async () => {
    const answers = new Map<string, { resolve: (usages: TopicUsages) => void; reject: (error: unknown) => void }>();
    const loadUsages = vi.fn((topicId: string) => new Promise<TopicUsages>((resolve, reject) => answers.set(topicId, { resolve, reject })));
    const wrapper = mount(TopicDeleteDialog, { props: { topic, loadUsages, submit: vi.fn() }, attachTo: document.body });
    await wrapper.setProps({ topic: { ...topic, id: 'tp2', name: 'Facturas' } });
    answers.get('tp2')!.resolve({ ...unused, topicId: 'tp2' });
    await flushPromises();
    answers.get('tp1')!.reject(Object.assign(new Error('x'), { data: { code: 'TOPIC_NOT_FOUND' } }));
    await flushPromises();
    expect(wrapper.find('[data-part="usages-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="usage-none"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says how many articles of Dojo lose the topic (ADR-0170 §1)', async () => {
    const { wrapper } = make({ articles: 2 });
    await flushPromises();
    expect(wrapper.get('[data-part="usage-articles"]').text()).toBe('Lo tienen 2 artículos de Tasuke Dojo, que dejan de tenerlo.');
    expect(wrapper.find('[data-part="usage-none"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
