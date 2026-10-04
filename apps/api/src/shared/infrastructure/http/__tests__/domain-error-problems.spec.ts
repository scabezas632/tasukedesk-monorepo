import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../kernel/domain-error.js';
import { DOMAIN_ERROR_PROBLEMS } from '../domain-error-problems.js';

// Every module that declares DomainError subclasses: the kernel and, per context, `domain/**/errors.ts`
// or `domain/**/*.errors.ts`. A new context needs no edit here: the glob picks its errors up.
const srcRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const errorFiles = globSync(
  ['shared/kernel/domain-error.ts', '*/domain/**/errors.ts', '*/domain/**/*.errors.ts'],
  { cwd: srcRoot },
);
const errorModules = await Promise.all(
  errorFiles.map((file) => import(/* @vite-ignore */ `${srcRoot}${file}`) as Promise<Record<string, unknown>>),
);

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

const allDomainErrorClasses = errorModules
  .flatMap((exports) => Object.values(exports))
  .filter(
    (value): value is DomainErrorClass =>
      typeof value === 'function' && value.prototype instanceof DomainError,
  );

describe('DOMAIN_ERROR_PROBLEMS', () => {
  it('finds the DomainError subclasses (guards against a broken glob)', () => {
    expect(allDomainErrorClasses.map((errorClass) => errorClass.name)).toContain('ConcurrencyError');
  });

  it.each(allDomainErrorClasses.map((errorClass) => [errorClass.name, errorClass] as const))(
    'has a row for %s',
    (_, errorClass) => {
      expect(DOMAIN_ERROR_PROBLEMS.some(([mapped]) => mapped === errorClass)).toBe(true);
    },
  );

  it('maps only 4xx and 5xx statuses with non-empty English titles', () => {
    for (const [, status, title] of DOMAIN_ERROR_PROBLEMS) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThanOrEqual(599);
      expect(title).toMatch(/^[A-Z][A-Za-z ]+$/);
    }
  });

  it('has one row per class and unique titles', () => {
    const classes = DOMAIN_ERROR_PROBLEMS.map(([errorClass]) => errorClass);
    expect(new Set(classes).size).toBe(classes.length);
    const titles = DOMAIN_ERROR_PROBLEMS.map(([, , title]) => title);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
