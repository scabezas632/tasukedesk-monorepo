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
    expect(parseTenancyEnv(env)).toEqual({ mode: TenancyMode.SINGLE, reservedSlugs: [], defaultTenantName: 'Default organization' });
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

describe('TENANT_RESERVED_SLUGS (decision 2026-10-09: the installation extends the reserved subdomains without a code change)', () => {
  it.each([
    ['unset', {}, []],
    ['empty', { TENANT_RESERVED_SLUGS: '' }, []],
    ['one label', { TENANT_RESERVED_SLUGS: 'acme' }, ['acme']],
    ['a list with spaces and a repeated label', { TENANT_RESERVED_SLUGS: ' acme , globex-2,acme ' }, ['acme', 'globex-2']],
  ])('reads %s', (_, env, expected) => {
    expect(parseTenancyEnv(env).reservedSlugs).toEqual(expected);
  });

  it.each([
    ['an upper-case label', 'acme,Globex', 'entry 2'],
    ['a dotted name', 'acme.corp', 'entry 1'],
    ['an empty entry', 'acme,,globex', 'entry 2'],
    ['a leading hyphen', '-acme', 'entry 1'],
    ['a label of 64 characters', 'x'.repeat(64), 'entry 1'],
  ])('fails the boot on %s, naming the variable and the position, never the value', (_, value, where) => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANT_RESERVED_SLUGS: value });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual(['TENANT_RESERVED_SLUGS']);
    expect((error as Error).message).toContain(where);
    expect((error as Error).message).not.toMatch(/acme|Globex|xxxx/);
  });
});

describe('TENANT_DEFAULT_NAME (decision 2026-10-10: the name of the default tenant of single mode)', () => {
  it.each([
    ['unset', {}, 'Default organization'],
    ['empty', { TENANT_DEFAULT_NAME: '' }, 'Default organization'],
    ['a name, trimmed', { TENANT_DEFAULT_NAME: '  Acme Desk  ' }, 'Acme Desk'],
    ['100 characters', { TENANT_DEFAULT_NAME: 'x'.repeat(100) }, 'x'.repeat(100)],
  ])('reads %s', (_, env, expected) => {
    expect(parseTenancyEnv(env).defaultTenantName).toBe(expected);
  });

  it.each([['blank', '   '], ['more than 100 characters', 'y'.repeat(101)]])('fails the boot on a name that is %s, naming the variable, never the value', (_, value) => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANT_DEFAULT_NAME: value });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual(['TENANT_DEFAULT_NAME']);
    expect((error as Error).message).not.toMatch(/yyyy/);
  });
});
