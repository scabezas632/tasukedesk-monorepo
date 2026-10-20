// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { FirstSteps } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import FirstStepsPanel from '../FirstStepsPanel.vue';

const PROVIDER = { id: '00000000-0000-7000-8000-0000000000f1', slug: 'acme-sso', displayName: 'Acme SSO', kind: 'OIDC', managedBy: 'TENANT', jitEnabled: false, eligible: true } as const;
const steps = (overrides: Partial<FirstSteps> = {}, done: readonly string[] = ['CREATE_PRODUCT', 'INVITE_AGENTS']): FirstSteps => ({
  dismissed: false,
  steps: (['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'] as const).map((id) => ({ id, done: done.includes(id) })),
  justInTime: { emailDomain: 'acme.example.com', publicDomain: false, providers: [PROVIDER] },
  ...overrides,
});
const make = (value: FirstSteps) => mount(FirstStepsPanel, { props: { steps: value }, attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the first steps of the installation (SP-13d)', () => {
  it('lists every step, each said done or pending in words, with the way to do it and the progress', () => {
    const wrapper = make(steps());
    const items = wrapper.findAll('[data-part="step"]');

    expect(items.map((item) => item.attributes('data-step'))).toEqual(['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS']);
    expect(items[0]?.get('[data-part="state"]').text()).toBe(es.firstSteps.done);
    expect(items[1]?.get('[data-part="state"]').text()).toBe(es.firstSteps.pending);
    expect(items[1]?.text()).toContain(es.firstSteps.steps.CONNECT_MAILBOX.text);
    expect(items[1]?.get('a').attributes('href')).toBe('/platform/mailboxes');
    expect(wrapper.get('[data-part="progress"]').text()).toBe('2 de 5 hechos');
    wrapper.unmount();
  });

  it('marks a done step with a check and a pending one without, and makes the way to do it the link of the whole row', () => {
    const wrapper = make(steps());
    const [done, pending] = wrapper.findAll('[data-part="step"]');
    expect(done?.attributes('data-done')).toBe('true');
    expect(done?.find('[data-part="check"]').exists()).toBe(true);
    expect(pending?.attributes('data-done')).toBe('false');
    expect(pending?.find('[data-part="check"]').exists()).toBe(false);
    const link = pending!.get('a.steps__link');
    expect(link.text()).toBe(es.firstSteps.steps.CONNECT_MAILBOX.action);
    expect(pending!.findAll('a')).toHaveLength(1); // one real link per row: the row is clickable through it, never a second target
    wrapper.unmount();
  });

  it('turns JIT on for the administrator\'s domain only after a confirmation that explains it', async () => {
    const wrapper = make(steps());
    await wrapper.get('[data-part="enable-jit"]').trigger('click');
    await flushPromises();

    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain('acme.example.com');
    expect(dialog.text()).toContain('Acme SSO');
    expect(wrapper.emitted('enableJit')).toBeUndefined();

    await dialog.get('[data-part="confirm-jit"]').trigger('click');
    expect(wrapper.emitted('enableJit')).toEqual([[PROVIDER.id, 'acme.example.com']]);
    wrapper.unmount();
  });

  it('says how to turn it on in a provider of the environment, and offers no click there', () => {
    const wrapper = make(steps({ justInTime: { emailDomain: 'acme.example.com', publicDomain: false, providers: [{ ...PROVIDER, managedBy: 'ENVIRONMENT', eligible: false }] } }));

    expect(wrapper.find('[data-part="enable-jit"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="jit-environment"]').text()).toContain('"jit": { "enabled": true, "allowedDomains": ["acme.example.com"] }');
    wrapper.unmount();
  });

  it('never offers it for a public e-mail domain', () => {
    const wrapper = make(steps({ justInTime: { emailDomain: 'gmail.com', publicDomain: true, providers: [{ ...PROVIDER, eligible: false }] } }));

    expect(wrapper.find('[data-part="enable-jit"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="jit-public"]').text()).toContain('gmail.com');
    wrapper.unmount();
  });

  it('can be dismissed', async () => {
    const wrapper = make(steps());
    await wrapper.get('[data-part="dismiss"]').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
    wrapper.unmount();
  });
});
