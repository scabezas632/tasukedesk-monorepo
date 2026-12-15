// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import { AUTOMATION_EVENT_GROUPS } from '../../../utils/automation-rule-draft';
import AutomationRuleStart from '../AutomationRuleStart.vue';

const NuxtLink = { props: ['to'], template: '<a><slot /></a>' };
const EVENTS = AUTOMATION_EVENT_GROUPS.flatMap(({ events }) => events);

const triggers = () => mount(AutomationRuleStart, { global: { stubs: { NuxtLink } } }).findAll('[data-part="rule-trigger"]');

describe('the triggers of a new rule, from scratch', () => {
  it('describe each one under its name, linked to the link with aria-describedby', () => {
    const links = triggers();
    const descriptions = ['TIME', ...EVENTS].map((start) => (start === 'TIME' ? es.config.automations.start.timeDescription : es.config.automations.eventDescription[start as keyof typeof es.config.automations.eventDescription]));
    expect(links.map((link) => link.attributes('aria-describedby') !== undefined)).not.toContain(false);
    expect(links).toHaveLength(descriptions.length);
    for (const link of links) {
      const description = link.element.querySelector(`#${link.attributes('aria-describedby')}`);
      expect(description?.textContent?.trim()).toBeTruthy();
      expect(descriptions).toContain(description!.textContent.trim());
    }
  });

  it('name each link by the trigger alone, so its description is read once, as the description', () => {
    const names = ['TIME', ...EVENTS].map((start) => (start === 'TIME' ? es.config.automations.start.time : es.config.automations.eventName[start as keyof typeof es.config.automations.eventName]));
    for (const link of triggers()) {
      const label = link.element.querySelector(`#${link.attributes('aria-labelledby')}`);
      expect(names).toContain(label?.textContent?.trim());
      expect(label?.contains(link.element.querySelector(`#${link.attributes('aria-describedby')}`))).toBe(false);
    }
  });

  it('give every description its own id', () => {
    const ids = triggers().map((link) => link.attributes('aria-describedby'));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the description of every trigger', () => {
  it.each([['es', es], ['en', en]] as const)('exists in %s for every event and for the time start', (_locale, messages) => {
    const { eventDescription, start } = messages.config.automations as { eventDescription: Record<string, string>; start: { timeDescription: string } };
    for (const event of EVENTS) expect(eventDescription[event], event).toBeTruthy();
    expect(start.timeDescription).toBeTruthy();
  });
});
