import { describe, expect, it, vi } from 'vitest';
import { LOGIN_ERROR_CODES, SESSION_ENDED, TENANT_SUSPENDED } from '../../../shared/utils/login-error-codes';
import { loginCodeOf } from '../identity-link';

// The rest of the link's return runs in the BFF (`profile-bff.spec.ts`); here only the pure reason of a 401, without h3 and the API client.
vi.mock('h3', () => ({ isError: () => false }));
vi.mock('../tasuke', () => ({ callApi: vi.fn() }));

// ADR-0102 §4.4: a 401 at the end of a link sends the agent to the login page, with a reason that page has words for and never a code from outside.
describe('the login reason of a link whose session ended', () => {
  it('forwards a reason the login page knows', () => {
    expect(loginCodeOf('AUTHENTICATION_FAILED')).toBe('AUTHENTICATION_FAILED');
    expect(loginCodeOf(TENANT_SUSPENDED)).toBe(TENANT_SUSPENDED);
    for (const code of LOGIN_ERROR_CODES) expect(loginCodeOf(code)).toBe(code);
  });

  it('reads a 401 without a code as an ended session', () => {
    expect(loginCodeOf(undefined)).toBe(SESSION_ENDED);
  });

  it('reads the ended session callApi answers as itself', () => {
    expect(loginCodeOf(SESSION_ENDED)).toBe(SESSION_ENDED);
  });

  it('never reflects a code the login page does not know: it reads as an ended session', () => {
    expect(loginCodeOf('SOMETHING_FROM_OUTSIDE')).toBe(SESSION_ENDED);
    expect(loginCodeOf('<script>')).toBe(SESSION_ENDED);
  });
});
