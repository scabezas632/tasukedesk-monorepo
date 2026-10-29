import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import type { EffectScope } from 'vue';
import es from '../../../i18n/locales/es.json';
import { pushToast, toasts } from '../../utils/toasts';
import { useCompanySuggestions } from '../useCompanySuggestions';
import { useConfigSubmit } from '../useConfigSubmit';

/** ADR-0092 §3, §6: the suggestions of companies as the companies page holds them, against an API the test answers by method and URL. */
type Answer = (url: string, options?: { method: string; body?: unknown }) => unknown;
const problem = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });
const page = (items: Array<{ domain: string; contactCount: number; dismissed: boolean }>) => ({ items, nextCursor: null });

let scope: EffectScope;
let api: ReturnType<typeof vi.fn>;

function make(answer: Answer) {
  api = vi.fn((url: string, options?: { method: string; body?: unknown }) => Promise.resolve().then(() => answer(url, options)));
  Object.assign(globalThis, { useApi: () => api, useConfigSubmit, pushToast });
  const refreshRegistry = vi.fn(() => Promise.resolve());
  scope = effectScope();
  const suggestions = scope.run(() => useCompanySuggestions(ref(true), refreshRegistry))!;
  return { suggestions, refreshRegistry };
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await nextTick();
};
const reads = (): string[] => api.mock.calls.filter(([, options]) => options === undefined).map(([url]) => url as string);
const writes = (): Array<[string, string]> => api.mock.calls.filter(([, options]) => options !== undefined).map(([url, options]) => [options.method as string, url as string]);

beforeEach(() => {
  toasts.value = [];
});
afterEach(() => {
  scope.stop();
});

describe('the company suggestions of the companies page', () => {
  it('reads the dismissed view again on retry, still with the dismissed ones', async () => {
    let failing = false;
    const { suggestions } = make((url) => {
      if (failing) throw problem(503, 'API_UNREACHABLE');
      return page(url.includes('includeDismissed') ? [{ domain: 'juanperez.cl', contactCount: 2, dismissed: true }] : []);
    });
    await settle();
    failing = true;
    suggestions.view.value = 'dismissed';
    await settle();
    expect(suggestions.status.value).toBe('error');
    failing = false;
    await suggestions.retry();
    expect(reads().at(-1)).toBe('/api/company-suggestions?limit=50&includeDismissed=true');
    expect(suggestions.rows.value.map((row) => row.domain)).toEqual(['juanperez.cl']);
  });

  describe('when the company is created and its domain refused', () => {
    const answer: Answer = (url, options) => {
      if (options === undefined) return page([{ domain: 'acme.cl', contactCount: 3, dismissed: false }]);
      if (url === '/api/companies') return { id: 'c9' };
      throw problem(409, 'COMPANY_DOMAIN_TAKEN');
    };

    it('reads the registry again, so the created company shows, and says the domain was not added and why', async () => {
      const { suggestions, refreshRegistry } = make(answer);
      await settle();
      const outcome = await suggestions.createCompany('acme.cl', { name: 'Acme', domain: 'acme.cl' });
      expect(outcome).toEqual({ ok: false, code: 'COMPANY_DOMAIN_TAKEN', companyId: 'c9' });
      expect(refreshRegistry).toHaveBeenCalledOnce();
      expect(toasts.value).toEqual([
        expect.objectContaining({
          kind: 'error',
          message: es.config.companies.suggestions.domainNotAdded.replace('{name}', 'Acme').replace('{reason}', es.errors.COMPANY_DOMAIN_TAKEN),
        }),
      ]);
      expect(suggestions.rows.value.map((row) => row.domain)).toEqual(['acme.cl']); // the domain still has no company
    });

    it('remembers the created company for that suggestion, so trying again later only adds the domain to it', async () => {
      const { suggestions } = make(answer);
      await settle();
      await suggestions.createCompany('acme.cl', { name: 'Acme', domain: 'acme.cl' });
      expect(suggestions.pendingCompanies.value).toEqual({ 'acme.cl': { companyId: 'c9', name: 'Acme' } });
      api.mockClear();
      await suggestions.createCompany('acme.cl', { name: 'Something else', domain: 'acme.cl' });
      expect(writes()).toEqual([['POST', '/api/companies/c9/domains']]);
    });

    it('forgets it once the domain is added, and hides that suggestion', async () => {
      let refuse = true;
      const { suggestions } = make((url, options) => {
        if (options === undefined) return page([{ domain: 'acme.cl', contactCount: 3, dismissed: false }]);
        if (url === '/api/companies') return { id: 'c9' };
        if (refuse) throw problem(409, 'COMPANY_DOMAIN_TAKEN');
        return undefined;
      });
      await settle();
      await suggestions.createCompany('acme.cl', { name: 'Acme', domain: 'acme.cl' });
      refuse = false;
      expect(await suggestions.createCompany('acme.cl', { name: 'Acme', domain: 'acme.cl' })).toEqual({ ok: true, companyId: 'c9' });
      expect(suggestions.pendingCompanies.value).toEqual({});
      expect(suggestions.rows.value).toEqual([]);
    });
  });

  it('takes away a suggestion the API no longer has (404) when dismissing it, reads the list again and keeps the code to say why', async () => {
    let gone = false;
    const { suggestions } = make((_url, options) => {
      if (options !== undefined) throw problem(404, 'COMPANY_SUGGESTION_NOT_FOUND');
      return page(gone ? [] : [{ domain: 'acme.cl', contactCount: 3, dismissed: false }]);
    });
    await settle();
    gone = true;
    const outcome = await suggestions.submit({ kind: 'companySuggestion.dismiss', domain: 'acme.cl' });
    expect(outcome).toEqual({ ok: false, code: 'COMPANY_SUGGESTION_NOT_FOUND' });
    expect(suggestions.rows.value).toEqual([]);
    expect(reads()).toHaveLength(2);
  });

  it('takes away a dismissed one the API no longer has (404) when restoring it, even if the list cannot be read again', async () => {
    let failing = false;
    const { suggestions } = make((_url, options) => {
      if (options !== undefined) throw problem(404, 'COMPANY_SUGGESTION_NOT_FOUND');
      if (failing) throw problem(503, 'API_UNREACHABLE');
      return page([{ domain: 'juanperez.cl', contactCount: 2, dismissed: true }]);
    });
    suggestions.view.value = 'dismissed';
    await settle();
    failing = true;
    await suggestions.submit({ kind: 'companySuggestion.restore', domain: 'juanperez.cl' });
    expect(suggestions.rows.value).toEqual([]);
  });

  it('reads the dismissed view again after a restoration, so one the API removed (no contacts left) is gone', async () => {
    let restored = false;
    const { suggestions } = make((_url, options) => {
      if (options !== undefined) {
        restored = true;
        return undefined; // 204: restored, and removed since no contact of it is left
      }
      return page(restored ? [] : [{ domain: 'juanperez.cl', contactCount: 2, dismissed: true }]);
    });
    suggestions.view.value = 'dismissed';
    await settle();
    expect(await suggestions.submit({ kind: 'companySuggestion.restore', domain: 'juanperez.cl' })).toEqual({ ok: true });
    expect(reads().at(-1)).toBe('/api/company-suggestions?limit=50&includeDismissed=true');
    expect(suggestions.rows.value).toEqual([]);
  });
});
