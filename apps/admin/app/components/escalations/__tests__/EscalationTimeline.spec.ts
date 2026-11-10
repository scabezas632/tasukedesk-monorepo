// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Escalation } from '@tasuke/sdk';
import EscalationTimeline from '../EscalationTimeline.vue';
import { escalation, lookup, question } from './fixtures';

/** What people wrote in the dialogue: a bare address between words, the line break kept. */
const WRITTEN = 'Logs en https://logs.example.com/run/42.\nRevisar';
const LINK = { href: '/redirect?url=https%3A%2F%2Flogs.example.com%2Frun%2F42', target: '_blank', rel: 'noopener noreferrer nofollow' };
const AT = '2026-10-13T12:00:00.000Z';

const timeline = (value: Escalation) => mount(EscalationTimeline, { props: { escalation: value, lookup, headingLevel: 3 } });

/** Every character as written, in its order, with the address a link through the redirect page (ADR-0108 §1, §2). */
function expectLinked(part: Pick<DOMWrapper<Element>, 'element' | 'findAll'>, text = WRITTEN): void {
  expect(part.element.textContent).toBe(text);
  const links = part.findAll('a');
  expect(links).toHaveLength(1);
  expect(links[0]?.text()).toBe('https://logs.example.com/run/42');
  expect(links[0]?.attributes()).toMatchObject(LINK);
}

describe('the dialogue of an escalation', () => {
  it('opens a bare address of the question waiting for the help desk through the redirect page', () => {
    const wrapper = timeline(escalation({ state: 'AWAITING_INFORMATION', informationRequests: [{ ...question, question: WRITTEN }] }));
    expectLinked(wrapper.get('[data-part="pending-question"] .message__body'));
  });

  it('opens a bare address of an answered question and of its answer through the redirect page', () => {
    const answered = { ...question, question: WRITTEN, answer: WRITTEN, answeredAt: AT, answeredBy: 'ada' };
    const wrapper = timeline(escalation({ state: 'IN_PROGRESS', informationRequests: [answered] }));
    expectLinked(wrapper.get('[data-part="questions"] .message:not(.message--reply) .message__body'));
    expectLinked(wrapper.get('[data-part="answer"]'));
  });

  it('opens a bare address of a note through the redirect page', () => {
    const wrapper = timeline(escalation({ notes: [{ id: 'n1', authorId: 'tomas', body: WRITTEN, createdAt: AT }] }));
    expectLinked(wrapper.get('[data-part="notes"] .message__body'));
  });

  it('opens a bare address of the reason of a redirect through the redirect page, the words around it as text', () => {
    const legs = [escalation().legs[0], { teamId: 'billing', level: 3, reason: WRITTEN, startedAt: AT, takenAt: null, takenBy: null }] as Escalation['legs'];
    const wrapper = timeline(escalation({ legs }));
    expectLinked(wrapper.get('[data-part="legs"] .fact__text'), `Motivo: ${WRITTEN}`);
  });

  it('opens a bare address of the closing words through the redirect page', () => {
    const wrapper = timeline(escalation({ state: 'RESOLVED', closure: { kind: 'RESOLVED', by: 'tomas', at: AT, text: WRITTEN } }));
    expectLinked(wrapper.get('[data-part="closure"] .fact__text--ink'));
  });

  it('keeps words without an address as text, and never reads them as markup', () => {
    const body = '<img src=x onerror=alert(1)>\nsin enlace: logs.example.com';
    const wrapper = timeline(escalation({ notes: [{ id: 'n1', authorId: 'tomas', body, createdAt: AT }] }));
    const part = wrapper.get('[data-part="notes"] .message__body');
    expect(part.element.textContent).toBe(body);
    expect(part.find('a').exists()).toBe(false);
    expect(part.find('img').exists()).toBe(false);
  });
});
