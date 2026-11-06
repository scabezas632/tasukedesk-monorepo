import { describe, expect, it } from 'vitest';
import { ACCOUNT_CHOOSER, LOGIN_REFERENCE_ALPHABET, LOGIN_REFERENCE_LENGTH, displayedLoginReference, loginReferenceOf, offersAccountChooser } from '../login-reference';

describe('the reference of a refused sign-in', () => {
  it('is 8 characters of a 32-letter alphabet without the look-alikes I, L, O and U', () => {
    expect(LOGIN_REFERENCE_LENGTH).toBe(8);
    expect(LOGIN_REFERENCE_ALPHABET).toHaveLength(32);
    expect(new Set(LOGIN_REFERENCE_ALPHABET).size).toBe(32);
    expect(LOGIN_REFERENCE_ALPHABET).not.toMatch(/[ILOU]/);
  });

  it('takes a value of exactly that shape, every letter of the alphabet included', () => {
    expect(loginReferenceOf('K7Q29FD4')).toBe('K7Q29FD4');
    expect(loginReferenceOf(LOGIN_REFERENCE_ALPHABET.slice(0, 8))).toBe('01234567');
    expect(loginReferenceOf(LOGIN_REFERENCE_ALPHABET.slice(24))).toBe('RSTVWXYZ');
  });

  it.each([undefined, null, 42, ['K7Q29FD4'], '', 'K7Q29FD', 'K7Q29FD45', 'k7q29fd4', 'K7Q2-9FD4', 'K7Q29FDI', 'K7Q29FDO', 'K7Q29FDL', 'K7Q29FDU', ' K7Q29FD4', 'K7Q29FD4\n', '<b>K7Q2</b>'])(
    'ignores anything else in the parameter (%s)',
    (value) => {
      expect(loginReferenceOf(value)).toBeUndefined();
    },
  );

  it('is shown in two groups of four', () => {
    expect(displayedLoginReference('K7Q29FD4')).toBe('K7Q2-9FD4');
  });
});

describe('the account chooser of a refused sign-in', () => {
  it('is offered for AUTHENTICATION_FAILED only', () => {
    expect(offersAccountChooser('AUTHENTICATION_FAILED')).toBe(true);
    for (const code of ['RATE_LIMITED', 'IDENTITY_LINKED_TO_ANOTHER_AGENT', 'SIGN_IN_CANCELLED', 'UNKNOWN', 'authentication_failed']) expect(offersAccountChooser(code)).toBe(false);
  });

  it('is asked for with one parameter and one value, the same for the page and the BFF', () => {
    expect(ACCOUNT_CHOOSER).toEqual({ param: 'account', value: 'choose' });
  });
});
