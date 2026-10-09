import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseTenancyEnv, TenancyMode } from '../tenancy.config.js';

describe('TENANCY_MODE (ADR-0030)', () => {
  it.each([
    ['unset', {}],
    ['empty', { TENANCY_MODE: '' }],
    ['single', { TENANCY_MODE: 'single' }],
    ['single with spaces', { TENANCY_MODE: ' single ' }],
  ])('is single mode when %s: today’s self-hosted installation keeps working with its env', (_, env) => {
    expect(parseTenancyEnv(env)).toEqual({ mode: TenancyMode.SINGLE });
  });

  it.each(['multi', 'SINGLE', 'hosted'])('refuses %s, naming the variable and never the value', (value) => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANCY_MODE: value });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual(['TENANCY_MODE']);
    expect((error as Error).message).not.toContain(value);
  });
});
