import { describe, expect, it } from 'vitest';
import { SETUP_CODE_LENGTH, formatSetupCode, normalizeSetupCode } from '../setup-code.js';

/** ADR-0052 §4: the one-time code that claims the first administrator of a self-hosted installation, typed or pasted from the API log. */
describe('the setup code (ADR-0052)', () => {
  const raw = '0123456789ABCDEFGHJKMNPQRSTVWX';

  it('is 30 Crockford base32 characters (150 bits), written in groups of five', () => {
    expect(SETUP_CODE_LENGTH * 5).toBeGreaterThanOrEqual(128);
    expect(formatSetupCode(raw)).toBe('01234-56789-ABCDE-FGHJK-MNPQR-STVWX');
  });

  it.each([
    ['the written form', '01234-56789-ABCDE-FGHJK-MNPQR-STVWX'],
    ['lower case with spaces around and inside', '  01234 56789 abcde-fghjk mnpqr stvwx '],
    ['the letters Crockford reads as digits (O as 0, I and L as 1)', 'O1234-56789-ABCDE-FGHJK-MNPQR-STVWX'],
  ])('reads %s', (_, typed) => {
    expect(normalizeSetupCode(typed)).toBe(raw);
  });

  it('reads I and L as 1', () => {
    expect(normalizeSetupCode(`I${raw.slice(1)}`)).toBe(`1${raw.slice(1)}`);
    expect(normalizeSetupCode(`l${raw.slice(1)}`)).toBe(`1${raw.slice(1)}`);
  });

  it.each([
    ['too short', raw.slice(1)],
    ['too long', `${raw}0`],
    ['a letter outside the alphabet', `U${raw.slice(1)}`],
    ['punctuation', `${raw.slice(1)}!`],
    ['nothing', ''],
    ['something huge', 'A'.repeat(10_000)],
  ])('refuses %s', (_, typed) => {
    expect(normalizeSetupCode(typed)).toBeUndefined();
  });
});
