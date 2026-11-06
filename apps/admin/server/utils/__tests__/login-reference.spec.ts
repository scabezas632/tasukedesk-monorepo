import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOGIN_REFERENCE_ALPHABET, loginReferenceOf } from '../../../shared/utils/login-reference';

const randomInt = vi.hoisted(() => vi.fn<(max: number) => number>());
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  randomInt.mockImplementation((max: number) => actual.randomInt(max));
  return { ...actual, randomInt };
});

const { loginFailure, loginFailureLine, newLoginReference, referenceFor } = await import('../login-reference');

afterEach(() => {
  randomInt.mockClear();
});

describe('newLoginReference', () => {
  it('draws each of its 8 characters from the cryptographic generator of Node, over the whole alphabet', () => {
    const reference = newLoginReference();
    expect(loginReferenceOf(reference)).toBe(reference);
    expect(randomInt).toHaveBeenCalledTimes(8);
    expect(randomInt.mock.calls.every(([max]) => max === LOGIN_REFERENCE_ALPHABET.length)).toBe(true);
  });

  it('is only what the generator drew: index for index into the alphabet, nothing else mixed in', () => {
    const draws = [0, 31, 1, 30, 2, 29, 16, 8];
    for (const draw of draws) randomInt.mockImplementationOnce(() => draw);
    expect(newLoginReference()).toBe(draws.map((index) => LOGIN_REFERENCE_ALPHABET[index]).join(''));
  });

  it('is a fresh value every time: a thousand draws repeat none', () => {
    const drawn = new Set(Array.from({ length: 1000 }, () => newLoginReference()));
    expect(drawn.size).toBe(1000);
  });

  it('takes no input at all, so nothing about the person, the session or the time can shape it', () => {
    expect(newLoginReference.length).toBe(0);
  });
});

describe('referenceFor', () => {
  it('gives a refused sign-in (AUTHENTICATION_FAILED) a reference', () => {
    expect(loginReferenceOf(referenceFor('AUTHENTICATION_FAILED'))).toBeDefined();
  });

  it.each(['RATE_LIMITED', 'LOGIN_STATE_INVALID', 'IDENTITY_LINKED_TO_ANOTHER_AGENT', 'API_UNREACHABLE', 'UNKNOWN'])('gives none to %s, which says its reason already', (code) => {
    expect(referenceFor(code)).toBeUndefined();
  });
});

describe('loginFailureLine', () => {
  it('writes the constant code, the internal reason and the reference on one line', () => {
    expect(loginFailureLine('login_failed', 'AUTHENTICATION_FAILED', { reason: 'organization_mismatch', reference: 'K7Q29FD4' })).toBe(
      'login_failed code=AUTHENTICATION_FAILED reason=organization_mismatch reference=K7Q29FD4',
    );
  });

  it('leaves out what it does not have', () => {
    expect(loginFailureLine('login_failed', 'RATE_LIMITED', {})).toBe('login_failed code=RATE_LIMITED');
    expect(loginFailureLine('login_start_failed', 'AUTHENTICATION_FAILED', { reference: 'K7Q29FD4' })).toBe('login_start_failed code=AUTHENTICATION_FAILED reference=K7Q29FD4');
  });
});

describe('loginFailure', () => {
  it('logs the very reference it hands to the redirect, on the line of the code and the reason', () => {
    const failure = loginFailure('login_failed', 'AUTHENTICATION_FAILED', 'not_an_agent');
    expect(loginReferenceOf(failure.reference)).toBe(failure.reference);
    expect(failure.line).toBe(`login_failed code=AUTHENTICATION_FAILED reason=not_an_agent reference=${failure.reference ?? ''}`);
  });

  it('logs a refused start with its reference too', () => {
    const failure = loginFailure('login_start_failed', 'AUTHENTICATION_FAILED');
    expect(failure.line).toBe(`login_start_failed code=AUTHENTICATION_FAILED reference=${failure.reference ?? ''}`);
  });

  it('draws no reference for another code', () => {
    expect(loginFailure('login_failed', 'RATE_LIMITED')).toEqual({ line: 'login_failed code=RATE_LIMITED' });
  });
});
