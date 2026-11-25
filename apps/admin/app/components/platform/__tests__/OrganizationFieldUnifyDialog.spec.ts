// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomFieldUnification, CustomFieldUnifications, OrganizationCustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ProductChoice } from '../../../utils/platform-admin';
import OrganizationFieldUnifyDialog from '../OrganizationFieldUnifyDialog.vue';

const copy = es.organizationFields.unify;
const field: OrganizationCustomField = { id: 'o1', key: 'plan', label: 'Plan', help: null, type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], archived: false };
const PRODUCTS: ProductChoice[] = [
  { id: 'p1', name: 'Obras', prefix: 'OBR', active: true },
  { id: 'p2', name: 'Finanzas', prefix: 'FIN', active: true },
];
const running = (done: number, status: 'RUNNING' | 'COMPLETED' = 'RUNNING'): CustomFieldUnification => ({
  failureReason: null,
  failedAt: null,
  id: 'u1',
  productId: 'p1',
  localFieldId: 'f1',
  status,
  ticketsAtStart: 12,
  rewritten: { tickets: done, topicRules: 0, conditions: 0, automationRules: 0 },
  startedAt: '2026-11-24T10:00:00.000Z',
  completedAt: status === 'COMPLETED' ? '2026-11-24T10:01:00.000Z' : null,
});
const OFFERED: CustomFieldUnifications = {
  candidates: [
    { productId: 'p1', name: 'Obras', localFieldId: 'f1', tickets: 12, eligible: true },
    { productId: 'p2', name: 'Finanzas', localFieldId: 'f2', tickets: 3, eligible: false, reason: 'VALUES' },
  ],
  unifications: [],
};
const aProblem = (code: string) => Object.assign(new Error(code), { data: { code } });

function make(load: (fieldId: string) => Promise<CustomFieldUnifications>, unify = vi.fn((): Promise<CustomFieldUnification> => Promise.resolve(running(0)))) {
  const loader = vi.fn(load);
  const wrapper = mount(OrganizationFieldUnifyDialog, { props: { field, products: PRODUCTS, load: loader, unify, pollMs: 1000 }, attachTo: document.body });
  return { wrapper, load: loader, unify };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('«Unificar productos»: a product field of the same key into an organization field (ADR-0120 §5, §12)', () => {
  it('names each product with its own field of the key, how many tickets have a value (not which), and whether it can be unified, in words', async () => {
    const { wrapper } = make(() => Promise.resolve(OFFERED));
    await flushPromises();
    const rows = wrapper.findAll('[data-part="unify-candidate"]');
    expect(rows.map((r) => r.get('[data-part="unify-product"]').text())).toEqual(['Obras', 'Finanzas']);
    expect(rows[0]?.get('[data-part="unify-tickets"]').text()).toBe(copy.tickets.replace('{count}', '12'));
    expect(rows[0]?.find('[data-part="unify-start"]').exists()).toBe(true);
    expect(rows[1]?.find('[data-part="unify-start"]').exists()).toBe(false);
    expect(rows[1]?.get('[data-part="unify-reason"]').text()).toBe(copy.reasons.VALUES);
    expect(wrapper.text()).not.toMatch(/VALUES|mergedInto|ORGANIZATION|PRODUCT\b/);
  });

  it('says when no product has its own field with the key', async () => {
    const { wrapper } = make(() => Promise.resolve({ candidates: [], unifications: [] }));
    await flushPromises();
    expect(wrapper.get('[data-part="unify-none"]').text()).toBe(copy.none.replace('{key}', 'plan'));
  });

  it('asks for confirmation with the ticket count and what stays read only, then unifies and shows the progress', async () => {
    let view = OFFERED;
    const { wrapper, unify } = make(() => Promise.resolve(view));
    await flushPromises();
    await wrapper.get('[data-part="unify-start"]').trigger('click');
    expect(document.body.querySelector('[data-part="unify-confirm"]')?.textContent).toContain('12');
    expect(document.body.querySelector('[data-part="unify-confirm"]')?.textContent).toContain(copy.confirmReadOnly.replace('{product}', 'Obras'));
    view = { candidates: OFFERED.candidates.slice(1), unifications: [running(5)] };
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(unify).toHaveBeenCalledWith('o1', 'p1', 'f1');
    expect(wrapper.get('[data-part="unify-progress"]').text()).toContain(copy.running.replace('{done}', '5').replace('{total}', '12'));
  });

  it('asks again while a unification runs, and stops once it is done', async () => {
    vi.useFakeTimers();
    const answers = [{ candidates: [], unifications: [running(4)] }, { candidates: [], unifications: [running(12, 'COMPLETED')] }];
    const { wrapper, load } = make(() => Promise.resolve(answers.shift() ?? { candidates: [], unifications: [running(12, 'COMPLETED')] }));
    await flushPromises();
    expect(wrapper.get('[data-part="unify-progress"]').text()).toContain('4');
    await vi.advanceTimersByTimeAsync(1000);
    await flushPromises();
    expect(wrapper.get('[data-part="unify-progress"]').text()).toBe(`Obras: ${copy.completed.replace('{done}', '12')}`);
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted('unified')).toHaveLength(1);
  });

  it('tells the page to read the fields again when the first answer already shows it done, and only once', async () => {
    vi.useFakeTimers();
    const { wrapper } = make(() => Promise.resolve({ candidates: [], unifications: [running(12, 'COMPLETED')] }));
    await flushPromises();
    expect(wrapper.emitted('unified')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(wrapper.emitted('unified')).toHaveLength(1);
  });

  it('tells the page when the unification it just asked for is already done at the first read after it', async () => {
    let view = OFFERED;
    const { wrapper } = make(() => Promise.resolve(view));
    await flushPromises();
    await wrapper.get('[data-part="unify-start"]').trigger('click');
    view = { candidates: OFFERED.candidates.slice(1), unifications: [running(12, 'COMPLETED')] };
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.emitted('unified')).toHaveLength(1);
  });

  it('tells the page to read the fields again when it closes while a unification runs, and stops asking', async () => {
    vi.useFakeTimers();
    const { wrapper, load } = make(() => Promise.resolve({ candidates: [], unifications: [running(4)] }));
    await flushPromises();
    expect(wrapper.emitted('unified')).toBeUndefined();
    await wrapper.get('form').trigger('submit'); // «Cerrar»
    expect(wrapper.emitted('unified')).toHaveLength(1);
    expect(wrapper.emitted('close')).toHaveLength(1);
    await wrapper.setProps({ field: undefined });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('says a failed read in words and keeps asking while it runs, waiting longer after each failure, until it is done', async () => {
    vi.useFakeTimers();
    const answers: (CustomFieldUnifications | Error)[] = [{ candidates: [], unifications: [running(4)] }, aProblem('INTERNAL_ERROR'), aProblem('INTERNAL_ERROR'), { candidates: [], unifications: [running(12, 'COMPLETED')] }];
    const { wrapper, load } = make(() => {
      const next = answers.shift() ?? { candidates: [], unifications: [running(12, 'COMPLETED')] };
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1000); // the first poll fails
    await flushPromises();
    expect(wrapper.find('[data-part="error"]').exists()).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999); // after a failure it waits twice as long
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await flushPromises();
    expect(load).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(3999); // and twice again after the second
    expect(load).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await flushPromises();
    expect(load).toHaveBeenCalledTimes(4);
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="unify-progress"]').text()).toBe(`Obras: ${copy.completed.replace('{done}', '12')}`);
    expect(wrapper.emitted('unified')).toHaveLength(1);
  });

  const failed = (reason: CustomFieldUnification['failureReason']): CustomFieldUnification => ({ ...running(3), status: 'FAILED', failureReason: reason, failedAt: '2026-11-24T10:01:00.000Z' });

  it.each([['OPTIONS'], ['ORGANIZATION_FIELD_UNAVAILABLE']] as const)('says a unification that failed (%s) in words, with no progress, and lets you try again through the confirmation', async (reason) => {
    const view: CustomFieldUnifications = { candidates: [OFFERED.candidates[0]!], unifications: [failed(reason)] };
    const { wrapper, unify } = make(() => Promise.resolve(view));
    await flushPromises();
    const row = wrapper.get('[data-part="unify-progress"]');
    expect(row.attributes('data-status')).toBe('FAILED');
    expect(row.get('[data-part="unify-failed"]').text()).toBe(`Obras: ${copy.failed} ${copy.failureReasons[reason]}`);
    expect(row.text()).not.toContain(copy.running.split(':')[0]!);
    expect(row.text()).not.toMatch(/OPTIONS|ORGANIZATION_FIELD_UNAVAILABLE/);
    expect(wrapper.emitted('unified')).toHaveLength(1); // the page reads its fields again: the product's field is editable again
    await row.get('[data-part="unify-retry"]').trigger('click');
    expect(document.body.querySelector('[data-part="unify-confirm"]')?.textContent).toContain(copy.confirmReadOnly.replace('{product}', 'Obras'));
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(unify).toHaveBeenCalledWith('o1', 'p1', 'f1');
  });

  it('tells the page to read the fields again when a running unification is next seen failed, once, and stops asking', async () => {
    vi.useFakeTimers();
    const answers = [{ candidates: [], unifications: [running(4)] }];
    const { wrapper, load } = make(() => Promise.resolve(answers.shift() ?? { candidates: [OFFERED.candidates[0]!], unifications: [failed('OPTIONS')] }));
    await flushPromises();
    expect(wrapper.emitted('unified')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    await flushPromises();
    expect(wrapper.get('[data-part="unify-progress"]').attributes('data-status')).toBe('FAILED');
    expect(wrapper.emitted('unified')).toHaveLength(1); // the product's field is editable again
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted('unified')).toHaveLength(1);
  });

  it('offers no retry for a failed unification while its field cannot be unified now, nor once a newer one exists', async () => {
    const ineligible: CustomFieldUnifications = { candidates: [{ ...OFFERED.candidates[0]!, eligible: false, reason: 'OPTIONS' }], unifications: [failed('OPTIONS')] };
    const { wrapper } = make(() => Promise.resolve(ineligible));
    await flushPromises();
    expect(wrapper.find('[data-part="unify-retry"]').exists()).toBe(false);
    // The field is offered and eligible again: only the newer unification of `f1` (newest first) hides the retry of the failed one.
    const superseded: CustomFieldUnifications = { candidates: [OFFERED.candidates[0]!], unifications: [{ ...running(12, 'COMPLETED'), id: 'u2' }, failed('OPTIONS')] };
    const again = make(() => Promise.resolve(superseded));
    await flushPromises();
    expect(again.wrapper.find('[data-part="unify-retry"]').exists()).toBe(false);
  });

  it('says a refusal in words and stays on the confirmation', async () => {
    const { wrapper } = make(() => Promise.resolve(OFFERED), vi.fn(() => Promise.reject(aProblem('CUSTOM_FIELD_UNIFYING'))));
    await flushPromises();
    await wrapper.get('[data-part="unify-start"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.CUSTOM_FIELD_UNIFYING);
    expect(document.body.querySelector('[data-part="unify-confirm"]')).not.toBeNull();
  });
});
