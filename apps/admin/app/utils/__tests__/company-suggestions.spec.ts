import { describe, expect, it, vi } from 'vitest';
import { createCompanyFromSuggestion, suggestedCompanyName } from '../company-suggestions';

const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

// ADR-0092 §3: the panel proposes the first label of the domain as the name; the administrator confirms or edits it.
describe('the name proposed for a suggested domain', () => {
  it.each([
    ['acme.cl', 'Acme'],
    ['soporte.acme.cl', 'Soporte'],
    ['mi-empresa.com.ar', 'Mi-empresa'],
    ['ACME.CL', 'ACME'],
    ['  acme.cl  ', 'Acme'],
    ['ñandú.cl', 'Ñandú'],
    ['localhost', 'Localhost'],
    ['.acme.cl', ''],
    ['', ''],
  ])('%j proposes %j', (domain, name) => {
    expect(suggestedCompanyName(domain)).toBe(name);
  });
});

describe('creating a company from a suggestion', () => {
  const answering = (answers: Record<string, () => Promise<unknown>>) =>
    vi.fn<(url: string, options: { method: string; body: unknown }) => Promise<unknown>>((url) => {
      const answer = answers[url];
      return answer === undefined ? Promise.reject(new Error(`unexpected ${url}`)) : answer();
    });

  it('creates the company with the normal call and then adds the domain to it with the normal call', async () => {
    const api = answering({ '/api/companies': () => Promise.resolve({ id: 'c1' }), '/api/companies/c1/domains': () => Promise.resolve(undefined) });
    expect(await createCompanyFromSuggestion(api, { name: 'Acme', domain: 'acme.cl' })).toEqual({ ok: true, companyId: 'c1' });
    expect(api.mock.calls).toEqual([
      ['/api/companies', { method: 'POST', body: { name: 'Acme' } }],
      ['/api/companies/c1/domains', { method: 'POST', body: { domain: 'acme.cl' } }],
    ]);
  });

  it('says why the company could not be created, and adds no domain', async () => {
    const api = answering({ '/api/companies': () => Promise.reject(refusal(409, 'COMPANY_NAME_TAKEN')) });
    expect(await createCompanyFromSuggestion(api, { name: 'Acme', domain: 'acme.cl' })).toEqual({ ok: false, code: 'COMPANY_NAME_TAKEN' });
    expect(api).toHaveBeenCalledOnce();
  });

  it('keeps the company it created when the domain is refused, so that a retry only adds the domain', async () => {
    const api = answering({ '/api/companies': () => Promise.resolve({ id: 'c1' }), '/api/companies/c1/domains': () => Promise.reject(refusal(409, 'COMPANY_DOMAIN_TAKEN')) });
    expect(await createCompanyFromSuggestion(api, { name: 'Acme', domain: 'acme.cl' })).toEqual({ ok: false, code: 'COMPANY_DOMAIN_TAKEN', companyId: 'c1' });
    api.mockClear();
    api.mockImplementation(() => Promise.resolve(undefined));
    expect(await createCompanyFromSuggestion(api, { name: 'Acme', domain: 'acme.cl', companyId: 'c1' })).toEqual({ ok: true, companyId: 'c1' });
    expect(api.mock.calls).toEqual([['/api/companies/c1/domains', { method: 'POST', body: { domain: 'acme.cl' } }]]);
  });

  it('treats an answer without the id of the new company as a failure it cannot name', async () => {
    const api = answering({ '/api/companies': () => Promise.resolve({}) });
    expect(await createCompanyFromSuggestion(api, { name: 'Acme', domain: 'acme.cl' })).toEqual({ ok: false, code: 'UNKNOWN' });
  });

  it('puts the id of the company in the address as a path segment', async () => {
    const api = answering({ '/api/companies/a%2Fb/domains': () => Promise.resolve(undefined) });
    expect(await createCompanyFromSuggestion(api, { name: 'Acme', domain: 'acme.cl', companyId: 'a/b' })).toEqual({ ok: true, companyId: 'a/b' });
  });
});
