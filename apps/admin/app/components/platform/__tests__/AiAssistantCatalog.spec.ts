// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AiAssistantCatalog from '../AiAssistantCatalog.vue';
import { ICON_PATHS } from '../../ui/icons';

type Standing = { client: 'slackbot'; enabled: boolean; available: boolean; unavailableReason: 'SLACK_NOT_CONNECTED' | null };
const slackbot = (enabled: boolean, available: boolean): Standing => ({ client: 'slackbot', enabled, available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' });
const stubs = { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } };
const make = (catalog: readonly Standing[]) => mount(AiAssistantCatalog, { props: { catalog }, global: { stubs } });

/** ADR-0103 §6: the catalog of «Asistentes de IA», one tile per client the API reports, each the link to its page. */
describe('the catalog of AI assistants', () => {
  it('shows each client as one link to its own page, with its name, its line and its state in words', () => {
    const wrapper = make([slackbot(false, true)]);
    const tile = wrapper.get('[data-part="assistant-tile"]');

    expect(tile.element.tagName).toBe('A');
    expect(tile.attributes('href')).toBe('/platform/ai-assistants/slackbot');
    expect(tile.get('[data-part="assistant-name"]').text()).toBe('Slackbot');
    expect(tile.get('[data-part="assistant-description"]').text()).toBe('Consulta la mesa desde Slack con la identidad de Slack de cada agente.');
    expect(tile.get('[data-part="state-word"]').text()).toBe('Deshabilitado');
    expect(tile.get('[data-part="state-tag"]').attributes('data-state')).toBe('off');
  });

  it('keeps the picture out of the accessible name: a generic icon, the name always in words', () => {
    const mark = make([slackbot(false, true)]).get('[data-part="assistant-mark"]');

    expect(mark.attributes('aria-hidden')).toBe('true');
    expect(mark.get('[data-part="assistant-icon"] path').attributes('d')).toBe(ICON_PATHS.message);
    expect(mark.text()).toBe('');
    expect(mark.find('img').exists()).toBe(false);
  });

  it.each<[string, Standing, string, string]>([
    ['enabled', slackbot(true, true), 'on', 'Habilitado'],
    ['disabled', slackbot(false, true), 'off', 'Deshabilitado'],
    ['unavailable without Slack', slackbot(false, false), 'unavailable', 'No disponible'],
    ['enabled while Slack is disconnected', slackbot(true, false), 'on', 'Habilitado · Slack desconectado'],
  ])('says %s with a mark and a word, never by colour alone', (_label, standing, tag, word) => {
    const tile = make([standing]).get('[data-part="assistant-tile"]');

    expect(tile.get('[data-part="state-tag"]').attributes('data-state')).toBe(tag);
    expect(tile.find('[data-part="state-mark"]').exists()).toBe(true);
    expect(tile.get('[data-part="state-word"]').text()).toBe(word);
  });

  it('says why a client is not available', () => {
    expect(make([slackbot(false, false)]).get('[data-part="assistant-reason"]').text()).toBe('Conecta Slack primero');
    expect(make([slackbot(true, false)]).find('[data-part="assistant-reason"]').exists()).toBe(false);
  });

  it('says in a line that nothing is enabled yet, and nothing once a client is', () => {
    expect(make([slackbot(false, true)]).get('[data-part="assistants-none-enabled"]').text()).toContain('Ninguna IA está habilitada todavía.');
    expect(make([slackbot(true, true)]).find('[data-part="assistants-none-enabled"]').exists()).toBe(false);
  });

  it('draws what the API reports and nothing else: no tile for a client it does not list, its id for one the panel has no copy for', () => {
    const wrapper = make([slackbot(false, true), { ...slackbot(false, true), client: 'newbot' as 'slackbot' }]);

    expect(wrapper.findAll('[data-part="assistant-tile"]').map((tile) => tile.attributes('data-client'))).toEqual(['slackbot', 'newbot']);
    expect(wrapper.findAll('[data-part="assistant-name"]')[1]?.text()).toBe('newbot');
  });
});
