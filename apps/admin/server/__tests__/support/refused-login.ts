import { expect } from 'vitest';
import { loginReferenceOf } from '../../../shared/utils/login-reference';

/**
 * T4: asserts a redirect is the login page of a refused sign-in: the one code, a reference the page would accept (the exported validator, never a copied pattern), the provider
 * when the chooser is offered and nothing else. Answers the reference.
 */
export function expectRefusedLogin(location: string | null, provider?: string): string {
  const url = new URL(location ?? '', 'http://panel.test');
  expect(url.pathname).toBe('/login');
  expect([...url.searchParams.keys()]).toEqual(provider === undefined ? ['error', 'reference'] : ['error', 'reference', 'provider']);
  expect(url.searchParams.get('error')).toBe('AUTHENTICATION_FAILED');
  const reference = url.searchParams.get('reference') ?? '';
  expect(loginReferenceOf(reference), 'a reference the page accepts').toBe(reference);
  if (provider !== undefined) expect(url.searchParams.get('provider')).toBe(provider);
  return reference;
}
