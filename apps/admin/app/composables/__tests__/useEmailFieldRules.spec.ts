// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import type { Mailbox } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import { useEmailFieldRules } from '../useEmailFieldRules';

const RULES = '/api/products/p1/automation-rules';
const mailbox = (overrides: Partial<Mailbox>): Partial<Mailbox> => ({ id: 'm', productId: 'p1', isDefault: false, status: 'CONNECTED', ...overrides });

/** ADR-0145 §4: the lines of «Formulario» about e-mail are for a product that receives it. */
describe('useEmailFieldRules', () => {
  const scopes: ReturnType<typeof effectScope>[] = [];
  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop());
    vi.unstubAllGlobals();
  });
  const start = async (answers: { mailboxes: Partial<Mailbox>[] | Error; rules?: unknown[] | Error }, active = true) => {
    const api = vi.fn((url: string) => {
      const answer = url === '/api/mailboxes' ? answers.mailboxes : (answers.rules ?? [{ id: 'r1' }]);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ items: answer, version: 1 });
    });
    vi.stubGlobal('useApi', () => api);
    const on = ref(active);
    const scope = effectScope();
    scopes.push(scope);
    const read = scope.run(() => useEmailFieldRules(ref('p1'), on))!;
    await flushPromises();
    return { api, on, read };
  };

  it.each<[string, Partial<Mailbox>[], boolean]>([
    ['its own connected mailbox', [mailbox({})], true],
    ['its own mailbox whose grant was revoked', [mailbox({ status: 'DISCONNECTED' })], true],
    ['the default mailbox', [mailbox({ productId: null, isDefault: true })], true],
    ['a mailbox never connected', [mailbox({ status: 'NOT_CONNECTED' })], false],
    ['the mailbox of another product', [mailbox({ productId: 'p2' })], false],
    ['no mailbox', [], false],
  ])('with %s, the product receives e-mail: %s → %s', async (_, mailboxes, receives) => {
    const { api, read } = await start({ mailboxes });
    expect(read.receivesEmail.value).toBe(receives);
    expect(read.rules.value).toEqual(receives ? [{ id: 'r1' }] : undefined);
    expect(api.mock.calls.some(([url]) => url === RULES)).toBe(receives);
  });

  it('says nothing when the mailboxes or the rules cannot be read', async () => {
    expect((await start({ mailboxes: new Error('down') })).read.receivesEmail.value).toBe(false);
    const { read } = await start({ mailboxes: [mailbox({})], rules: new Error('down') });
    expect(read.receivesEmail.value).toBe(true);
    expect(read.rules.value).toBeUndefined();
  });

  it('reads nothing until the page may show the form', async () => {
    const { api, on, read } = await start({ mailboxes: [mailbox({})] }, false);
    expect(api).not.toHaveBeenCalled();
    on.value = true;
    await flushPromises();
    expect(read.receivesEmail.value).toBe(true);
  });
});
