import { addCompanyDomainRequestSchema, createCompanyRequestSchema, renameCompanyRequestSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { Company } from '../src/contacts/domain/company.js';
import { StaticFreeEmailProviders } from '../src/contacts/domain/free-email-providers.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers they check are written twice. This is the gate between them: a request the schema lets in
 * is never refused by the domain for its size alone (a 422 the contract did not announce), nor does the schema refuse what the domain would take. Where the wire is looser on
 * purpose (what a domain IS belongs to the domain), the domain's answer is pinned.
 */
describe('the limits of the companies contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const providers = new StaticFreeEmailProviders();
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;

  it('name: 200 characters, and not one more, padded, decomposed or not; blank is refused by both', () => {
    for (const [value, accepted, label] of [
      [text(200), true, '200'],
      [text(201), false, '201'],
      [padded(text(200)), true, 'padded 200'],
      [padded(text(201)), false, 'padded 201'],
      ['   ', false, 'blank'],
      [`${text(199)}é`, true, '200 once composed'],
      [`${text(200)}é`, false, '201 once composed'],
    ] as const) {
      expect(Company.create({ name: value }, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(createCompanyRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
      expect(renameCompanyRequestSchema.safeParse({ name: value }).success, `rename contract ${label}`).toBe(accepted);
      const renamed = Company.create({ name: 'Acme' }, ctx).unwrap().rename(value, ctx);
      expect(renamed.isOk(), `rename domain ${label}`).toBe(accepted);
    }
  });

  // The wire is looser on purpose: it bounds the text an admin typed, and the domain says what a domain is.
  it('domain: the wire takes up to 512 characters of what was typed, and the domain refuses what is not a plain DNS name, naming the field', () => {
    const add = (domain: string) => Company.create({ name: 'Acme' }, ctx).unwrap().addDomain(domain, providers, ctx);
    for (const [typed, accepted] of [
      ['acme.example.com', true],
      ['@ACME.example.com', true],
      [padded('acme.example.com'), true],
      ['ada@example.test', false],
      ['acme.example.com/path', false],
      ['localhost', false],
      [`${text(250)}.com`, false], // 254 characters: the wire lets it in, the domain refuses it
    ] as const) {
      expect(addCompanyDomainRequestSchema.safeParse({ domain: typed }).success, `contract ${typed.slice(0, 20)}`).toBe(true);
      expect(add(typed).isOk(), `domain ${typed.slice(0, 20)}`).toBe(accepted);
    }
    expect(add('ada@example.test').unwrapErr()).toMatchObject({ code: 'INVALID_COMPANY_DATA', field: 'domain' });
    expect(addCompanyDomainRequestSchema.safeParse({ domain: text(512) }).success).toBe(true);
    expect(addCompanyDomainRequestSchema.safeParse({ domain: text(513) }).success).toBe(false);
  });
});
