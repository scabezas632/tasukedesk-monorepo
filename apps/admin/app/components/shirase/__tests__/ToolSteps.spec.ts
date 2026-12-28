// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ToolSteps from '../monitoring/ToolSteps.vue';
import { URL_SIGNALS } from './monitoring-fixtures';

const steps = es.shirase.monitoring.steps;
const make = (props: Record<string, unknown>) => mount(ToolSteps, { props: { url: URL_SIGNALS, secret: 'tsm_abc', ...props } as never, attachTo: document.body });
const values = (wrapper: ReturnType<typeof make>) => wrapper.findAll('input').map((input) => (input.element as HTMLInputElement).value);
const code = (wrapper: ReturnType<typeof make>) => wrapper.findAll('pre').map((pre) => pre.text().replace(/\s+/g, ' '));
afterEach(() => {
  document.body.innerHTML = '';
});

describe('what to paste in each tool', () => {
  it('gives New Relic the address, the header, the key, the body and the two notifications', () => {
    const wrapper = make({ tool: 'NEW_RELIC' });
    expect(values(wrapper)).toEqual([URL_SIGNALS, 'X-Monitoring-Key', 'tsm_abc']);
    expect(code(wrapper)).toEqual(['{ "externalId": {{ json issueId }}, "signal": {{ json state }}, "services": {{ json accumulations.policyName }} }']);
    expect(wrapper.text()).toContain(steps.NEW_RELIC.enable);
    expect(wrapper.findAll('ol > li')).toHaveLength(4);
  });

  it('says that a service of New Relic is an alert policy, and what to change for it to be an entity', () => {
    const wrapper = make({ tool: 'NEW_RELIC' });
    expect(wrapper.get('[data-part="services-note"]').text()).toBe(steps.NEW_RELIC.services);
    expect(code(wrapper)[0]).toContain('accumulations.policyName');
    for (const name of ['accumulations.policyName', 'entitiesData.names']) expect(steps.NEW_RELIC.services).toContain(`«${name}»`);
    for (const tool of ['DATADOG', 'GRAFANA', 'ALERTMANAGER', 'OTHER']) expect(make({ tool }).find('[data-part="services-note"]').exists(), tool).toBe(false);
  });

  it('gives Datadog its own body, and another tool the own format', () => {
    expect(code(make({ tool: 'DATADOG' }))).toEqual(['{ "externalId": "$ALERT_CYCLE_KEY", "signal": "$ALERT_TRANSITION", "services": ["$TAGS[service]"] }']);
    expect(code(make({ tool: 'OTHER' }))).toEqual(['{ "externalId": "…", "signal": "fired o recovered", "services": ["…"] }']);
  });

  it('asks Grafana for no body', () => {
    const wrapper = make({ tool: 'GRAFANA' });
    expect([values(wrapper), code(wrapper)]).toEqual([[URL_SIGNALS, 'X-Monitoring-Key', 'tsm_abc'], []]);
    expect(wrapper.text()).toContain('No hace falta el cuerpo: entendemos el que Grafana ya envía.');
  });

  it('gives Alertmanager its receiver, which copies whole', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const wrapper = make({ tool: 'ALERTMANAGER' });
    expect(code(wrapper)[0]).toContain(`- url: ${URL_SIGNALS} send_resolved: true http_config: http_headers: X-Monitoring-Key: secrets: ['tsm_abc']`);
    expect(wrapper.text()).toContain('No hace falta el cuerpo: entendemos el que Alertmanager ya envía.');
    expect(wrapper.text()).toContain(steps.route);
    await wrapper.get('[data-part="copy-block"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("secrets: ['tsm_abc']"));
  });

  it('keeps the lines of what is pasted whole, in a block of its own that the keyboard can scroll', () => {
    const block = make({ tool: 'ALERTMANAGER' }).get('[data-part="block-text"]');
    expect(block.attributes()).toMatchObject({ role: 'group', tabindex: '0', 'aria-label': steps.receiver });
  });

  it('says where the key is when it is not known any more, and writes a placeholder in the receiver', () => {
    const wrapper = make({ tool: 'NEW_RELIC', secret: undefined });
    expect(values(wrapper)).toEqual([URL_SIGNALS, 'X-Monitoring-Key']);
    expect(wrapper.text()).toContain(steps.kept);
    expect(code(make({ tool: 'ALERTMANAGER', secret: undefined }))[0]).toContain(`secrets: ['${steps.keyPlaceholder}']`);
  });
});
