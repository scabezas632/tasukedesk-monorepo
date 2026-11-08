// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { setLocale } from '../../../test-support/setup';
import { setDisplayTimeZone } from '../../../utils/format';
import type { IdentityRow } from '../../../utils/profile';
import ProfileAccessCard from '../ProfileAccessCard.vue';

const done = () => Promise.resolve({ ok: true } as const);
const card = (rows: IdentityRow[]) => mount(ProfileAccessCard, { props: { rows, linkable: [], unlink: done, startLink: done } });
const workspace: IdentityRow = { provider: 'workspace', label: 'Google Workspace', current: true, canUnlink: false, lastSignInAt: '2026-11-07T13:05:00.000Z' };
const okta: IdentityRow = { provider: 'okta', label: 'Okta', current: false, canUnlink: true };
const lineOf = (wrapper: ReturnType<typeof card>, provider: string) => wrapper.get(`[data-part="identity"][data-provider="${provider}"] [data-part="last-sign-in"]`);

// ADR-0102 §4.2: each linked account says when the agent last signed in with it, in the agent's time zone; one without a record says so in neutral words.
describe('the last sign-in of each account on «Acceso»', () => {
  afterEach(() => {
    setDisplayTimeZone(null);
    setLocale('es');
  });

  it('shows the date and time of the last sign-in in the agent’s time zone, as a machine-readable instant', () => {
    setDisplayTimeZone('America/Santiago');
    const line = lineOf(card([workspace, okta]), 'workspace');
    expect(line.text()).toBe('Último ingreso: 7 nov 2026, 10:05');
    expect(line.get('time').attributes('datetime')).toBe('2026-11-07T13:05:00.000Z');
  });

  it('follows the agent’s zone when it changes', async () => {
    setDisplayTimeZone('America/Santiago');
    const wrapper = card([workspace]);
    setDisplayTimeZone('Asia/Tokyo');
    await nextTick();
    expect(lineOf(wrapper, 'workspace').text()).toBe('Último ingreso: 7 nov 2026, 22:05');
  });

  it('says no sign-in was recorded for an account without one, with no date', () => {
    const line = lineOf(card([workspace, okta]), 'okta');
    expect(line.text()).toBe('Sin ingresos registrados');
    expect(line.find('time').exists()).toBe(false);
  });

  it('says both in English', () => {
    setLocale('en');
    setDisplayTimeZone('UTC');
    const wrapper = card([workspace, okta]);
    expect(lineOf(wrapper, 'workspace').text()).toBe('Last sign-in: Nov 7, 2026, 13:05');
    expect(lineOf(wrapper, 'okta').text()).toBe('No sign-ins recorded');
  });
});
