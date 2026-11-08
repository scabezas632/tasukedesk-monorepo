import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { McpSigningKey } from '../../domain/mcp-signing-key-ring.js';
import type { McpSigningKeys } from '../mcp-signing-keys.js';
import { MCP_SIGNING_KEY_ROTATED, RotateMcpSigningKey } from '../rotate-mcp-signing-key.js';

const RING = '00000000-0000-7000-8000-0000000000e1';
const key = { kid: 'k2', signsFrom: new Date('2026-11-08T12:10:00.000Z') } as McpSigningKey;
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: true, memberships: [], teamIds: [] } as const;

const world = (rotate: McpSigningKeys['rotate']) => {
  const events = new InMemoryEventRecorder();
  const calls = { rotations: 0 };
  const keys: Pick<McpSigningKeys, 'rotate'> = { rotate: () => ((calls.rotations += 1), rotate()) };
  const useCase = new RotateMcpSigningKey(keys, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()));
  return { events, calls, useCase };
};

describe('RotateMcpSigningKey (ADR-0103 §3, Firma; manual and audited, decided 2026-11-07)', () => {
  it('rotates for a TENANT_ADMIN and records the new key once, by its public id and when it signs', async () => {
    const { events, useCase } = world(() => Promise.resolve(Ok({ ringId: RING, key, generated: true })));
    expect(expectOk(await useCase.execute({ actor: admin }))).toEqual({ kid: 'k2', signsFrom: key.signsFrom });
    expect(events.events.map((event) => [event.type, event.aggregateId, event.payload])).toEqual([[MCP_SIGNING_KEY_ROTATED, RING, { kid: 'k2', signsFrom: '2026-11-08T12:10:00.000Z' }]]);
  });

  it('records nothing when the rotation generated no key (the grace of a previous one)', async () => {
    const { events, useCase } = world(() => Promise.resolve(Ok({ ringId: RING, key, generated: false })));
    expectOk(await useCase.execute({ actor: admin }));
    expect(events.events).toEqual([]);
  });

  it('refuses any other actor before touching the ring, and passes the refusal of a missing master key on', async () => {
    const { calls, useCase } = world(() => Promise.resolve(Ok({ ringId: RING, key, generated: true })));
    expectErr(await useCase.execute({ actor: { ...admin, tenantAdmin: false } }), InsufficientRoleError);
    expectErr(await useCase.execute({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }), InsufficientRoleError);
    expect(calls.rotations).toBe(0);
    const unsealed = world(() => Promise.resolve(Err(new SecretSealingNotConfiguredError())));
    expectErr(await unsealed.useCase.execute({ actor: admin }), SecretSealingNotConfiguredError);
    expect(unsealed.events.events).toEqual([]);
  });
});
