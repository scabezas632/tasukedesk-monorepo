// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AiAssistantMark from '../AiAssistantMark.vue';
import { ICON_PATHS } from '../../ui/icons';
import type { IconName } from '../../ui/icons';

const make = (client: string, name: string) => mount(AiAssistantMark, { props: { client, name } });

/** ADR-0103 §6: the picture of an AI assistant is a generic icon of the panel's own set, never a provider's brand mark. */
describe('the mark of an AI assistant', () => {
  it.each<[string, string, IconName]>([
    ['slackbot', 'Slackbot', 'message'],
    ['claude', 'Claude', 'sparkle'],
    ['chatgpt', 'ChatGPT', 'quote'],
    ['cursor', 'Cursor', 'code'],
    ['gemini', 'Gemini', 'link'],
    ['another-client', 'Another', 'plug'],
    ['', 'Sin nombre', 'plug'],
  ])('draws %s with the %s icon', (client, name, icon) => {
    const mark = make(client, name).get('[data-part="assistant-mark"]');

    expect(mark.get('[data-part="assistant-icon"] path').attributes('d')).toBe(ICON_PATHS[icon]);
    expect(mark.find('[data-part="assistant-logo"]').exists()).toBe(false);
  });

  it('stays decorative: hidden from assistive technology, no text of its own, the client in a data attribute', () => {
    const mark = make('claude', 'Claude').get('[data-part="assistant-mark"]');

    expect(mark.attributes('aria-hidden')).toBe('true');
    expect(mark.attributes('data-client')).toBe('claude');
    expect(mark.text()).toBe('');
    expect(mark.find('[data-part="assistant-monogram"]').exists()).toBe(false);
  });

  it('gives each known client its own icon, unlike the fallback', () => {
    const drawings = ['slackbot', 'claude', 'unknown'].map((client) => make(client, client).get('[data-part="assistant-icon"] path').attributes('d'));
    expect(new Set(drawings).size).toBe(3);
  });
});
