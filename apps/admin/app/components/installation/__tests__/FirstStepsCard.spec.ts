// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { FirstSteps } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../test-support/setup';
import FirstStepsCard from '../FirstStepsCard.vue';

const IDS = ['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'] as const;
const steps = (pending: number): FirstSteps => ({
  dismissed: false,
  steps: IDS.map((id, index) => ({ id, done: index >= pending })),
  justInTime: { emailDomain: null, publicDomain: false, providers: [] },
});
const make = (value: FirstSteps) => mount(FirstStepsCard, { props: { steps: value }, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
afterEach(() => setLocale('es'));

describe('the first steps card of the shell (SP-13d)', () => {
  it.each([
    [1, 'Te falta 1 paso para que la mesa de ayuda empiece a trabajar.'],
    [3, 'Te faltan 3 pasos para que la mesa de ayuda empiece a trabajar.'],
  ])('says how many steps are left, in the singular for one (%i)', (pending, text) => {
    expect(make(steps(pending)).get('[data-part="first-steps-card"] p').text()).toBe(text);
  });

  it.each([
    [1, '1 step is left for the help desk to start working.'],
    [2, '2 steps are left for the help desk to start working.'],
  ])('says it in English too (%i)', (pending, text) => {
    setLocale('en');
    expect(make(steps(pending)).get('[data-part="first-steps-card"] p').text()).toBe(text);
  });

  it('is not shown once every step is done', () => {
    expect(make(steps(0)).find('[data-part="first-steps-card"]').exists()).toBe(false);
  });
});
