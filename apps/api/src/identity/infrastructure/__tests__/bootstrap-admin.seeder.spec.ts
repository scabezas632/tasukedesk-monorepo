import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { InvalidAgentDataError } from '../../domain/identity.errors.js';
import type { BootstrapOutcome, BootstrapTenantAdminCommand } from '../../application/bootstrap-tenant-admin.js';
import { BootstrapAdminSeeder } from '../bootstrap-admin.seeder.js';
import type { BootstrapRunner } from '../bootstrap-admin.seeder.js';
import { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const CONFIG = { provider: 'google', subject: 'subject-secret-1', displayName: 'Root Admin Person', email: 'root.person@example.test' } as const;

const tenants = new TenantContext();
/** Records when the default tenant was seeded, next to the bootstrap calls. */
const trace: string[] = [];
const defaultTenant = { seed: (): Promise<void> => Promise.resolve(void trace.push('default tenant')) };
const seeder = (config: typeof CONFIG | undefined, bootstrap: BootstrapRunner, tenant = defaultTenant): BootstrapAdminSeeder => new BootstrapAdminSeeder(config, bootstrap, tenants, TEST_TENANT_ID, tenant);

class FakeBootstrap {
  readonly calls: BootstrapTenantAdminCommand[] = [];
  readonly tenantsInContext: string[] = [];
  constructor(private readonly result: Result<BootstrapOutcome, InvalidAgentDataError>) {}
  execute(command: BootstrapTenantAdminCommand): Promise<Result<BootstrapOutcome, InvalidAgentDataError>> {
    this.calls.push(command);
    trace.push('bootstrap');
    this.tenantsInContext.push(tenants.current());
    return Promise.resolve(this.result);
  }
}

describe('BootstrapAdminSeeder', () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    trace.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    vi.spyOn(Logger.prototype, 'log').mockImplementation(record);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(record);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing without a default tenant (hosted mode, S9): no seeding, no bootstrap', async () => {
    const bootstrap = new FakeBootstrap(Ok({ kind: 'CREATED', agentId: 'agent-1' }));
    await new BootstrapAdminSeeder(undefined, bootstrap, tenants, undefined, defaultTenant).onApplicationBootstrap();
    expect(trace).toEqual([]);
    expect(bootstrap.calls).toEqual([]);
  });

  it('does nothing when the bootstrap is not configured', async () => {
    const bootstrap = new FakeBootstrap(Ok({ kind: 'ALREADY_PRESENT' }));
    await seeder(undefined, bootstrap).onApplicationBootstrap();
    expect(bootstrap.calls).toEqual([]);
    expect(lines).toEqual([]);
  });

  // ADR-0052 §4: without BOOTSTRAP_ADMIN_*, the first administrator is claimed with a setup code the boot offers (inside the default tenant, after seeding it).
  it('offers a setup code inside the default tenant when the bootstrap is not configured', async () => {
    const offered: string[] = [];
    const setup = { execute: (tenantId: string) => Promise.resolve(void offered.push(`${tenantId} in ${tenants.current()}`, ...trace)) };
    await new BootstrapAdminSeeder(undefined, new FakeBootstrap(Ok({ kind: 'ALREADY_PRESENT' })), tenants, TEST_TENANT_ID, defaultTenant, setup).onApplicationBootstrap();
    expect(offered).toEqual([`${TEST_TENANT_ID} in ${TEST_TENANT_ID}`, 'default tenant']);
  });

  it('offers no setup code when the bootstrap is configured, nor without a default tenant (hosted mode)', async () => {
    const offered: string[] = [];
    const setup = { execute: (tenantId: string) => Promise.resolve(void offered.push(tenantId)) };
    await new BootstrapAdminSeeder(CONFIG, new FakeBootstrap(Ok({ kind: 'ALREADY_PRESENT' })), tenants, TEST_TENANT_ID, defaultTenant, setup).onApplicationBootstrap();
    await new BootstrapAdminSeeder(undefined, new FakeBootstrap(Ok({ kind: 'ALREADY_PRESENT' })), tenants, undefined, defaultTenant, setup).onApplicationBootstrap();
    expect(offered).toEqual([]);
  });

  it('runs the bootstrap with the configured values', async () => {
    const bootstrap = new FakeBootstrap(Ok({ kind: 'CREATED', agentId: 'agent-1' }));
    await seeder(CONFIG, bootstrap).onApplicationBootstrap();
    expect(bootstrap.calls).toEqual([{ ...CONFIG, tenantId: TEST_TENANT_ID }]);
  });

  // ADR-0030: the first admin belongs to the default tenant, so the tenant exists before it.
  it('seeds the default tenant before the first admin', async () => {
    await seeder(CONFIG, new FakeBootstrap(Ok({ kind: 'CREATED', agentId: 'agent-1' }))).onApplicationBootstrap();
    expect(trace).toEqual(['default tenant', 'bootstrap']);
  });

  it('never bootstraps an admin when the default tenant could not be seeded', async () => {
    const bootstrap = new FakeBootstrap(Ok({ kind: 'CREATED', agentId: 'agent-1' }));
    const failing = { seed: () => Promise.reject(new Error('default tenant failed')) };
    await expect(seeder(CONFIG, bootstrap, failing).onApplicationBootstrap()).rejects.toThrow('default tenant failed');
    expect(bootstrap.calls).toEqual([]);
  });

  it('runs it as the system of its tenant, inside that tenant (ADR-0030): a seeder is not a request', async () => {
    const bootstrap = new FakeBootstrap(Ok({ kind: 'CREATED', agentId: 'agent-1' }));
    await seeder(CONFIG, bootstrap).onApplicationBootstrap();
    expect(bootstrap.tenantsInContext).toEqual([TEST_TENANT_ID]);
  });

  it.each<BootstrapOutcome>([{ kind: 'CREATED', agentId: 'agent-1' }, { kind: 'ALREADY_PRESENT' }])(
    'logs the outcome %j without personal data',
    async (outcome) => {
      await seeder(CONFIG, new FakeBootstrap(Ok(outcome))).onApplicationBootstrap();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(outcome.kind.toLowerCase());
      expect(lines.join(' ')).not.toMatch(/subject-secret-1|Root Admin Person|root\.person|example\.test/);
    },
  );

  it('fails the boot when the configured identity belongs to another agent: an operator misconfiguration, no personal data', async () => {
    const configured = seeder(CONFIG, new FakeBootstrap(Ok({ kind: 'IDENTITY_TAKEN' })));
    const error: unknown = await configured.onApplicationBootstrap().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('BOOTSTRAP_ADMIN_PROVIDER');
    expect((error as Error).message).toContain('is not an active tenant admin'); // it may be a non-admin agent OR an inactive admin
    expect((error as Error).message).not.toContain('non-admin agent');
    expect(`${(error as Error).message} ${lines.join(' ')}`).toMatch(/bootstrap_admin_identity_taken/);
    expect(`${(error as Error).message} ${lines.join(' ')}`).not.toMatch(/subject-secret-1|Root Admin Person|root\.person/);
  });

  it('fails the boot when the bootstrap fails, logging the error code only', async () => {
    const configured = seeder(CONFIG, new FakeBootstrap(Err(new InvalidAgentDataError('email'))));
    await expect(configured.onApplicationBootstrap()).rejects.toBeInstanceOf(InvalidAgentDataError);
    expect(lines.join(' ')).toContain('INVALID_AGENT_DATA');
    expect(lines.join(' ')).not.toMatch(/subject-secret-1|Root Admin Person|root\.person/);
  });
});
