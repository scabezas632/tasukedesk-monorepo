// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ZendeskConnection } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { aConnection } from '../../../test-support/zendesk';
import ZendeskConnectStep from '../ZendeskConnectStep.vue';

const make = (connection: ZendeskConnection | null, props: Record<string, unknown> = {}) => mount(ZendeskConnectStep, { props: { connection, ...props }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

async function fill(wrapper: ReturnType<typeof make>, values: { subdomain: string; email: string; token: string; rpm?: string }): Promise<void> {
  await wrapper.get('[data-part="zendesk-subdomain"] input').setValue(values.subdomain);
  await wrapper.get('[data-part="zendesk-email"] input').setValue(values.email);
  await wrapper.get('[data-part="zendesk-token"] input').setValue(values.token);
  if (values.rpm !== undefined) await wrapper.get('[data-part="zendesk-rpm"] input').setValue(values.rpm);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
}

describe('the connection step of the Zendesk import (ADR-0079 §2)', () => {
  it('asks for the subdomain, the email and the token in a password field, and sends them once', async () => {
    const wrapper = make(null);
    expect(wrapper.get('[data-part="zendesk-token"] input').attributes('type')).toBe('password');
    expect(wrapper.get('[data-part="zendesk-token"] input').attributes('autocomplete')).toBe('new-password');

    await fill(wrapper, { subdomain: ' acme ', email: 'admin@acme.test', token: 'zd-secret' });

    expect(wrapper.emitted('connect')).toEqual([[{ subdomain: 'acme', email: 'admin@acme.test', apiToken: 'zd-secret' }]]);
    expect((wrapper.get('[data-part="zendesk-token"] input').element as HTMLInputElement).value).toBe(''); // never kept once sent
    wrapper.unmount();
  });

  it('sends the requests per minute only when the advanced option is given, and refuses one out of range', async () => {
    const wrapper = make(null);

    await fill(wrapper, { subdomain: 'acme', email: 'admin@acme.test', token: 't', rpm: '5000' });
    expect(wrapper.emitted('connect')).toBeUndefined();
    expect(wrapper.text()).toContain(es.zendeskImport.connect.form.requestsPerMinuteInvalid);

    await fill(wrapper, { subdomain: 'acme', email: 'admin@acme.test', token: 't', rpm: '120' });
    expect(wrapper.emitted('connect')).toEqual([[{ subdomain: 'acme', email: 'admin@acme.test', apiToken: 't', requestsPerMinute: 120 }]]);
    wrapper.unmount();
  });

  // P5 review: an empty required field said nothing; each one now says it is needed, tied to its control.
  it('does not send a form with an empty field, and says which fields are needed', async () => {
    const wrapper = make(null);
    await fill(wrapper, { subdomain: 'acme', email: '', token: '' });

    expect(wrapper.emitted('connect')).toBeUndefined();
    expect(wrapper.get('[data-part="zendesk-email"]').text()).toContain(es.zendeskImport.connect.form.required);
    expect(wrapper.get('[data-part="zendesk-token"]').text()).toContain(es.zendeskImport.connect.form.required);
    expect(wrapper.get('[data-part="zendesk-subdomain"]').text()).not.toContain(es.zendeskImport.connect.form.required);

    await fill(wrapper, { subdomain: 'acme', email: 'admin@acme.test', token: 't' });
    expect(wrapper.text()).not.toContain(es.zendeskImport.connect.form.required);
    expect(wrapper.emitted('connect')).toHaveLength(1);
    wrapper.unmount();
  });

  it('shows a connection with its last test and never a token, and tests it again', async () => {
    const wrapper = make(aConnection({ lastTest: { at: '2026-10-23T10:00:00.000Z', outcome: 'NOT_ADMIN' } }));

    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.get('[data-part="zendesk-subdomain-value"]').text()).toBe('acme');
    expect(wrapper.get('[data-part="zendesk-last-test"]').text()).toContain(es.zendeskImport.connect.outcome.NOT_ADMIN);
    expect(wrapper.get('[data-part="state-tag"]').attributes('data-state')).toBe('configured');

    await wrapper.get('[data-part="zendesk-test"]').trigger('click');
    expect(wrapper.emitted('test')).toHaveLength(1);
    wrapper.unmount();
  });

  it('asks before disconnecting, and disconnects only once confirmed', async () => {
    const wrapper = make(aConnection());

    await wrapper.get('[data-part="zendesk-disconnect"]').trigger('click');
    expect(wrapper.emitted('disconnect')).toBeUndefined();
    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain(es.zendeskImport.connect.confirm.text);

    await dialog.get('[data-part="zendesk-confirm-disconnect"]').trigger('click');
    expect(wrapper.emitted('disconnect')).toHaveLength(1);
    wrapper.unmount();
  });

  it('offers to connect with other credentials, keeping the subdomain and the email but never the token', async () => {
    const wrapper = make(aConnection());

    await wrapper.get('[data-part="zendesk-replace"]').trigger('click');

    expect((wrapper.get('[data-part="zendesk-subdomain"] input').element as HTMLInputElement).value).toBe('acme');
    expect((wrapper.get('[data-part="zendesk-email"] input').element as HTMLInputElement).value).toBe('admin@acme.test');
    expect((wrapper.get('[data-part="zendesk-token"] input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });

  it('says that a finished migration needs a new connection to import again', () => {
    const wrapper = make(null, { finished: true });
    expect(wrapper.get('.notice--fact').text()).toBe(es.zendeskImport.connect.afterFinish);
    wrapper.unmount();
  });
});
