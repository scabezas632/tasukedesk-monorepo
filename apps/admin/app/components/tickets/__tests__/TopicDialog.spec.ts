// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import TopicDialog from '../TopicDialog.vue';

const topic = (id: string, name: string, parentTopicId: string | null, depth: number, archived = false): Topic => ({ id, productId: 'p', name, parentTopicId, depth, archived });
// Aplicación Mobile › Problema de Login › Android; Aplicación Mobile › Pagos (archived); Portal Web.
const topics: Topic[] = [
  topic('web', 'Portal Web', null, 1),
  topic('mobile', 'Aplicación Mobile', null, 1),
  topic('login', 'Problema de Login', 'mobile', 2),
  topic('android', 'Android', 'login', 3),
  topic('pay', 'Pagos', 'mobile', 2, true),
];
const make = (props: Record<string, unknown> = {}) => mount(TopicDialog, { props: { open: true, currentTopicId: null, topics, busy: false, ...props }, attachTo: document.body });
type W = ReturnType<typeof make>;
const selects = (wrapper: W) => wrapper.findAll('select');
const values = (wrapper: W) => selects(wrapper).map((s) => (s.element as HTMLSelectElement).value);
const optionsOf = (wrapper: W, index: number) => selects(wrapper)[index]!.findAll('option').map((o) => o.text());
const preview = (wrapper: W) => wrapper.get('[data-part="preview"]').text();
const sep = es.common.pathSeparator;

describe('choosing the topic of a ticket with cascading selectors (ADR-0042)', () => {
  it('starts with one selector of the active main topics, "no topic" first, and invites the most specific one', () => {
    const wrapper = make();
    expect(selects(wrapper)).toHaveLength(1);
    expect(optionsOf(wrapper, 0)).toEqual([es.tickets.topic.none, 'Aplicación Mobile', 'Portal Web']);
    expect(wrapper.text()).toContain(es.tickets.topic.hint);
    expect(preview(wrapper)).toBe(es.tickets.topic.previewNone);
    wrapper.unmount();
  });

  it('opens the next level when the chosen topic has active subtopics, up to three, and leaves out the archived ones', async () => {
    const wrapper = make();
    await selects(wrapper)[0]!.setValue('mobile');
    expect(selects(wrapper)).toHaveLength(2);
    expect(optionsOf(wrapper, 1)).toEqual([es.tickets.topic.noSubtopic, 'Problema de Login']);
    await selects(wrapper)[1]!.setValue('login');
    expect(selects(wrapper)).toHaveLength(3);
    await selects(wrapper)[2]!.setValue('android');
    expect(preview(wrapper)).toBe(es.tickets.topic.preview.replace('{path}', ['Aplicación Mobile', 'Problema de Login', 'Android'].join(sep)));
    await selects(wrapper)[0]!.setValue('web');
    expect(selects(wrapper)).toHaveLength(1); // a topic without subtopics: no next level, and the deeper choices are gone
    wrapper.unmount();
  });

  it('starts on the topic the ticket has, level by level', () => {
    const wrapper = make({ currentTopicId: 'android' });
    expect(values(wrapper)).toEqual(['mobile', 'login', 'android']);
    wrapper.unmount();
  });

  it('sends the most specific topic chosen, a main topic alone too (any node is valid)', async () => {
    const wrapper = make({ currentTopicId: 'android' });
    await selects(wrapper)[1]!.setValue('');
    expect(preview(wrapper)).toBe(es.tickets.topic.preview.replace('{path}', 'Aplicación Mobile'));
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['mobile']]);
    wrapper.unmount();
  });

  it('just closes when nothing changed', async () => {
    const wrapper = make({ currentTopicId: 'web' });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  // Product decision (2026-10-09): a ticket may open without a topic, but a change never takes it out.
  it('never takes the topic out: with no topic chosen it asks for one and does not save', async () => {
    const wrapper = make({ currentTopicId: 'web' });
    await selects(wrapper)[0]!.setValue('');
    expect(preview(wrapper)).toBe(es.tickets.topic.previewNone);
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it('says when the ticket has an archived topic, which is not offered again, and starts with nothing chosen', () => {
    const wrapper = make({ currentTopicId: 'pay' });
    expect(wrapper.get('[data-part="archived-current"]').text()).toBe(es.tickets.topic.archivedCurrent.replace('{path}', ['Aplicación Mobile', 'Pagos'].join(sep)));
    expect(values(wrapper)).toEqual(['']);
    wrapper.unmount();
  });

  it('says why the API refused, keeping the choice', () => {
    const wrapper = make({ error: 'TOPIC_NOT_AVAILABLE' });
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_NOT_AVAILABLE);
    wrapper.unmount();
  });
});
