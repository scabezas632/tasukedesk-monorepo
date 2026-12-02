// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AiAssistantManualConfig from '../AiAssistantManualConfig.vue';

/** ADR-0132 §3: the configuration a client is given by hand; its copy button copies the snippet (never the client id) and says whether it could. */
const config = { file: '~/.cursor/mcp.json', clientId: 'tasuke-cursor', snippet: '{\n  "mcpServers": {}\n}', noteKey: 'aiAssistants.manual.note.cursor' };
const make = () => mount(AiAssistantManualConfig, { props: { config }, attachTo: document.body });
const stubClipboard = (writeText: (text: string) => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the configuration to copy', () => {
  it('copies exactly the snippet and says it was copied', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    const wrapper = make();

    await wrapper.get('[data-part="assistant-config-copy"]').trigger('click');
    await flushPromises();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(config.snippet);
    expect(wrapper.get('[data-part="assistant-config-copied"]').text()).toBe('Copiado.');
    expect(wrapper.find('[data-part="assistant-config-copy-failed"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says the browser refused the clipboard, and no longer says copied', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    stubClipboard(writeText);
    const wrapper = make();
    await wrapper.get('[data-part="assistant-config-copy"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="assistant-config-copied"]').exists()).toBe(true);

    await wrapper.get('[data-part="assistant-config-copy"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[role="alert"][data-part="assistant-config-copy-failed"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="assistant-config-copied"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('names the client id once to a screen reader, and shows the note of its key', () => {
    const wrapper = make();
    expect(wrapper.findAll('[aria-label="ID de cliente"]')).toHaveLength(1);
    expect(wrapper.get('[data-part="assistant-config-note"]').text()).toContain('Cursor primero intenta');
    wrapper.unmount();
  });
});
