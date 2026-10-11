import { describe, expect, it } from 'vitest';
import { organizationLoginUrl, panelScreen } from '../organization';

const problem = (code: string, extra: Record<string, unknown> = {}): unknown => ({ data: { statusCode: 404, data: { code, ...extra } } });

describe('panelScreen (S9)', () => {
  it.each([
    ['single mode', { mode: 'SINGLE' }],
    ['an organization’s subdomain', { mode: 'HOSTED', kind: 'ORGANIZATION', slug: 'acme', name: 'Acme Corp' }],
    ['an answer it does not know', { mode: 'SOMETHING' }],
  ])('shows the panel in %s', (_, answer) => {
    expect(panelScreen(answer, undefined)).toEqual({ kind: 'APP' });
  });

  it('shows the form on the base domain', () => {
    expect(panelScreen({ mode: 'HOSTED', kind: 'BASE', baseUrl: 'https://desk.example.com' }, undefined)).toEqual({ kind: 'BASE', baseUrl: 'https://desk.example.com' });
  });

  it('shows the not-found page, with the way to the form, for an organization nobody has', () => {
    expect(panelScreen(undefined, problem('ORGANIZATION_NOT_FOUND', { baseUrl: 'https://desk.example.com' }))).toEqual({ kind: 'NOT_FOUND', baseUrl: 'https://desk.example.com' });
  });

  it('shows the unavailable page when the organization cannot be checked now', () => {
    expect(panelScreen(undefined, problem('ORGANIZATION_UNAVAILABLE'))).toEqual({ kind: 'UNAVAILABLE' });
  });

  it('shows the panel when the question itself failed: the BFF still guards every route', () => {
    expect(panelScreen(undefined, new Error('offline'))).toEqual({ kind: 'APP' });
  });
});

describe('organizationLoginUrl (Q16: the base domain only navigates to <slug>.<base>/login)', () => {
  const base = 'https://desk.example.com';

  it.each([
    ['acme', 'https://acme.desk.example.com/login'],
    ['  Acme ', 'https://acme.desk.example.com/login'],
    ['acme.desk.example.com', 'https://acme.desk.example.com/login'],
    ['https://acme.desk.example.com/', 'https://acme.desk.example.com/login'],
    ['https://acme.desk.example.com/login', 'https://acme.desk.example.com/login'],
    ['a-1', 'https://a-1.desk.example.com/login'],
  ])('sends %j to %s', (input, url) => {
    expect(organizationLoginUrl(base, input)).toBe(url);
  });

  it('keeps the port and the scheme of the base', () => {
    expect(organizationLoginUrl('http://localhost:3001', 'acme')).toBe('http://acme.localhost:3001/login');
  });

  it.each(['', 'ac me', '-acme', 'acme.example.org', 'a.b', 'xn--acme', 'x'.repeat(64), 'acme/../evil', 'evil.com/x'])('refuses %j', (input) => {
    expect(organizationLoginUrl(base, input)).toBeUndefined();
  });
});
