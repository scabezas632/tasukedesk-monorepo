import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { BudgetRateLimiter, UnlimitedRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InsufficientRoleError, RateLimitedError } from '../../../identity/domain/identity.errors.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { CachedInstallationDiagnosis, GetInstallationStatus, INSTALLATION_STATUS_TTL_MS } from '../get-installation-status.js';
import type { DiagnosisFinding, InstallationDiagnosis } from '../ports/installation-diagnosis.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000p1', role: 'PRODUCT_ADMIN' }] };

const ok = (code: string): DiagnosisFinding => ({ check: 'mongodb', status: 'ok', code, title: 'MongoDB', text: 'bien', facts: {} });
const warn: DiagnosisFinding = { check: 'migrations', status: 'warn', code: 'MIGRATIONS_PENDING', title: 'Migraciones', text: 'pendientes', cause: 'c', fix: 'f', facts: {} };

/** Counts the runs: the diagnosis is the expensive part (network probes, a second connection). */
class CountingDiagnosis implements InstallationDiagnosis {
  runs = 0;
  constructor(private readonly findings: readonly DiagnosisFinding[]) {}
  run(): Promise<readonly DiagnosisFinding[]> {
    this.runs += 1;
    return Promise.resolve(this.findings);
  }
}

const make = (findings: readonly DiagnosisFinding[] = [ok('MONGO_READY')], limiter: RateLimiter = new UnlimitedRateLimiter()) => {
  const clock = new FakeClock(new Date('2026-10-12T12:00:00Z'));
  const diagnosis = new CountingDiagnosis(findings);
  const useCase = new GetInstallationStatus(new CachedInstallationDiagnosis(diagnosis, clock), limiter);
  return { clock, diagnosis, useCase };
};

describe('GetInstallationStatus (ADR-0052 §5, «Instalación»)', () => {
  it('answers the diagnosis to the organization administrator, with when it ran and its worst outcome', async () => {
    const { useCase } = make([ok('MONGO_READY'), warn]);

    const status = expectOk(await useCase.execute({ actor: admin }));

    expect(status).toEqual({ checkedAt: new Date('2026-10-12T12:00:00Z'), summary: 'warn', findings: [ok('MONGO_READY'), warn] });
  });

  it.each<[string, ActorRef]>([
    ['a PRODUCT_ADMIN', productAdmin],
    ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: '00000000-0000-7000-8000-0000000000p1', apiKeyId: 'k', scopes: [] }],
  ])('refuses %s before anything runs', async (_, actor) => {
    const { useCase, diagnosis } = make();

    expectErr(await useCase.execute({ actor }), InsufficientRoleError);
    expect(diagnosis.runs).toBe(0);
  });

  it('runs the diagnosis once for every request within the cache window, and again after it', async () => {
    const { useCase, diagnosis, clock } = make();

    await Promise.all([useCase.execute({ actor: admin }), useCase.execute({ actor: admin })]);
    clock.advance({ seconds: INSTALLATION_STATUS_TTL_MS / 1000 - 1 });
    await useCase.execute({ actor: admin });
    expect(diagnosis.runs).toBe(1);

    clock.advance({ seconds: 1 });
    const fresh = expectOk(await useCase.execute({ actor: admin }));
    expect([diagnosis.runs, fresh.checkedAt]).toEqual([2, clock.now()]);
  });

  it('limits the requests of one administrator (429 with the seconds to wait)', async () => {
    const { useCase } = make(undefined, new BudgetRateLimiter(2, 30));

    expectOk(await useCase.execute({ actor: admin }));
    expectOk(await useCase.execute({ actor: admin }));
    const refused = expectErr(await useCase.execute({ actor: admin }), RateLimitedError);

    expect(refused.retryAfterSeconds).toBe(30);
  });

  it('runs again after a diagnosis that failed instead of keeping the fault', async () => {
    const clock = new FakeClock(new Date('2026-10-12T12:00:00Z'));
    let calls = 0;
    const flaky: InstallationDiagnosis = { run: () => (++calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve([ok('MONGO_READY')])) };
    const useCase = new GetInstallationStatus(new CachedInstallationDiagnosis(flaky, clock), new UnlimitedRateLimiter());

    await expect(useCase.execute({ actor: admin })).rejects.toThrow('boom');
    expect(expectOk(await useCase.execute({ actor: admin })).summary).toBe('ok');
  });
});
