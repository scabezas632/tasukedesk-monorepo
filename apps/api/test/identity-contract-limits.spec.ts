import { apiKeySchema, createApiKeyRequestSchema, linkIdentityRequestSchema, registerAgentRequestSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { Agent } from '../src/identity/domain/agent.js';
import { ApiKey } from '../src/identity/domain/api-key.js';
import { SCOPES } from '../src/shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schema of `@tasuke/contracts` cannot import the domain, so the numbers it checks are written twice. This is the gate between them: each limit is the same on
 * both sides of the boundary, so a request the schema lets in is never refused by the domain for the length alone (a 422 the contract did not announce), nor does the
 * schema refuse what the domain would take. Where the wire is looser on purpose (what an address or a provider IS belongs to the domain), the domain's answer is pinned.
 */
describe('the limits of the identity contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;
  const registers = (input: { displayName: string; email?: string }): boolean => Agent.register(input, ctx).isOk();
  const wireRegisters = (body: Record<string, unknown>): boolean => registerAgentRequestSchema.safeParse(body).success;
  const anAgent = (): Agent => Agent.register({ displayName: 'Ada' }, ctx).unwrap();

  it('name: 255 characters, and not one more, padded or not; blank is refused by both', () => {
    for (const [value, accepted, label] of [[text(255), true, '255'], [text(256), false, '256'], [padded(text(255)), true, 'padded 255'], [padded(text(256)), false, 'padded 256'], ['   ', false, 'blank']] as const) {
      expect(registers({ displayName: value }), `domain ${label}`).toBe(accepted);
      expect(wireRegisters({ displayName: value }), `contract ${label}`).toBe(accepted);
    }
  });

  it('address: 255 characters, and not one more, padded or not', () => {
    const address = (length: number): string => `${text(length - '@b.test'.length)}@b.test`;
    for (const [value, accepted, label] of [[address(255), true, '255'], [address(256), false, '256'], [padded(address(255)), true, 'padded 255'], [padded(address(256)), false, 'padded 256']] as const) {
      expect(registers({ displayName: 'Ada', email: value }), `domain ${label}`).toBe(accepted);
      expect(wireRegisters({ displayName: 'Ada', email: value }), `contract ${label}`).toBe(accepted);
    }
  });

  it('address: the wire checks the length only, so a text that is not an address reaches the domain, which refuses it (INVALID_AGENT_DATA)', () => {
    expect(wireRegisters({ displayName: 'Ada', email: 'not an address' })).toBe(true);
    expect(registers({ displayName: 'Ada', email: 'not an address' })).toBe(false);
  });

  it('subject: 255 characters, and not one more; blank is the one text the wire lets through and the domain refuses', () => {
    for (const [value, accepted, label] of [[text(255), true, '255'], [text(256), false, '256']] as const) {
      expect(anAgent().linkIdentity({ provider: 'google', subject: value }, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(linkIdentityRequestSchema.safeParse({ provider: 'google', subject: value }).success, `contract ${label}`).toBe(accepted);
    }
    expect(linkIdentityRequestSchema.safeParse({ provider: 'google', subject: '   ' }).success).toBe(true);
    expect(anAgent().linkIdentity({ provider: 'google', subject: '   ' }, ctx).isErr()).toBe(true);
  });

  it('provider: a slug of at most 32 characters; the wire refuses what is too long, the domain what is not a slug', () => {
    for (const [value, accepted, label] of [['p'.repeat(32), true, '32'], ['p'.repeat(33), false, '33']] as const) {
      expect(anAgent().linkIdentity({ provider: value, subject: 's' }, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(linkIdentityRequestSchema.safeParse({ provider: value, subject: 's' }).success, `contract ${label}`).toBe(accepted);
    }
    expect(linkIdentityRequestSchema.safeParse({ provider: 'Google', subject: 's' }).success).toBe(true); // not a slug: the domain's call
    expect(anAgent().linkIdentity({ provider: 'Google', subject: 's' }, ctx).isErr()).toBe(true);
  });

  describe('API keys', () => {
    const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
    const ADMIN = '00000000-0000-7000-8000-00000000ad01';
    const issues = (label: string): boolean => ApiKey.issue({ productId: PRODUCT, label, scopes: ['tickets:read'], prefix: 'a'.repeat(16), secretHash: 'b'.repeat(64), createdBy: ADMIN }, ctx).isOk();
    const wireCreates = (label: string): boolean => createApiKeyRequestSchema.safeParse({ productId: PRODUCT, label, scopes: ['tickets:read'] }).success;

    it('label: 100 characters, and not one more, padded or not; blank is refused by both', () => {
      for (const [value, accepted, label] of [[text(100), true, '100'], [text(101), false, '101'], [padded(text(100)), true, 'padded 100'], [padded(text(101)), false, 'padded 101'], ['   ', false, 'blank']] as const) {
        expect(issues(value), `domain ${label}`).toBe(accepted);
        expect(wireCreates(value), `contract ${label}`).toBe(accepted);
      }
    });

    it('scopes: the catalog of the contract is the catalog of the kernel, in both directions, and a key holds at most all of them', () => {
      for (const scope of SCOPES) expect(createApiKeyRequestSchema.safeParse({ productId: PRODUCT, label: 'x', scopes: [scope] }).success, scope).toBe(true);
      expect(createApiKeyRequestSchema.shape.scopes.element.options).toEqual([...SCOPES]);
      expect(apiKeySchema.shape.scopes.element.options).toEqual([...SCOPES]);
      expect(createApiKeyRequestSchema.safeParse({ productId: PRODUCT, label: 'x', scopes: [...SCOPES] }).success).toBe(true); // every scope at once
      expect(createApiKeyRequestSchema.safeParse({ productId: PRODUCT, label: 'x', scopes: [...SCOPES, ...SCOPES] }).success).toBe(false); // but not the same ones twice over
    });
  });
});
