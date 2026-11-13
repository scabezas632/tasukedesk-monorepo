import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductNameReader } from '../../../../test/in-memory/in-memory-product-name.reader.js';
import { InMemoryProductReportAccessReader } from '../../../../test/in-memory/in-memory-product-report-access.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTicketDependencyFactStore } from '../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { Product } from '../../../products/domain/product.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { GetInternalRequestMetrics } from '../get-internal-request-metrics.js';
import { SatisfactionReportPolicy } from '../satisfaction-report.policy.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ORIGIN_TICKET = '00000000-0000-7000-8000-0000000000c1';
const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-11-01T00:00:00.000Z');
const NOW = new Date('2026-11-10T00:00:00.000Z');

const agent = (memberships: readonly { productId: string; role: ProductRole }[], tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships,
  teamIds: [],
});

describe('GetInternalRequestMetrics: the time the tickets of a product waited on other products (ADR-0110 §6)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  let products: InMemoryProductRepository;
  let facts: InMemoryTicketDependencyFactStore;
  let metrics: GetInternalRequestMetrics;
  let productId: string;
  let targetId: string;

  const read = (actor: ActorRef, id = productId) => metrics.execute({ actor, productId: id, from: FROM, to: TO });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    facts = new InMemoryTicketDependencyFactStore();
    metrics = new GetInternalRequestMetrics(facts, new InMemoryProductReportAccessReader(products), new InMemoryProductNameReader(products), new SatisfactionReportPolicy(), new FakeClock(NOW));
    const product = expectOk(Product.create({ name: 'Implementaciones', prefix: 'IMP', timeZone: 'America/Santiago' }, system()));
    const target = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, system()));
    expectOk(await products.save(product));
    expectOk(await products.save(target));
    productId = product.id;
    targetId = target.id;
  });

  it('follows the access of the product reports: its satisfaction survey minimum role, PRODUCT_ADMIN by default', async () => {
    expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }])));
    expect(expectErr(await read(agent([{ productId, role: 'SUPERVISOR' }])), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_ADMIN');
    const product = (await products.findById(productId)).unwrap();
    expectOk(
      product.configureSatisfactionSurvey(
        { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'AGENT', template: null },
        system(),
      ),
    );
    expectOk(await products.save(product));
    expectOk(await read(agent([{ productId, role: 'AGENT' }])));
  });

  it('refuses an outsider before telling whether the product exists, a tenant admin without a role and a service', async () => {
    expectErr(await read(agent([]), GHOST), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([], true)), ProductAdministrationNotAllowedError);
    expectErr(await read({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId: GHOST, scopes: [] }), ProductAdministrationNotAllowedError);
    expectErr(await read(agent([{ productId: GHOST, role: 'PRODUCT_ADMIN' }]), GHOST), ProductNotFoundError);
  });

  it('computes the indicators from the dependency projection, names each destination product and measures open ones until now', async () => {
    const ids = { dependencyId: GHOST, originTicketId: ORIGIN_TICKET, originProductId: productId, dependentTicketId: ADA, dependentProductId: targetId };
    await facts.record(ids, { kind: 'OPENED', at: new Date('2026-10-31T00:00:00.000Z'), version: 1 });
    const view = expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }]), productId.toUpperCase()));
    expect(view).toEqual({
      from: FROM.toISOString(),
      to: TO.toISOString(),
      ticketCount: 1,
      waitingSeconds: 86_400,
      byProduct: [{ productId: targetId, name: 'TI', ticketCount: 1, waitingSeconds: 86_400 }],
    });
  });

  it('names a destination product it can no longer read as null', async () => {
    await facts.record({ dependencyId: GHOST, originTicketId: ORIGIN_TICKET, originProductId: productId, dependentTicketId: ADA, dependentProductId: GHOST }, { kind: 'OPENED', at: FROM, version: 1 });
    expect(expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }]))).byProduct).toEqual([{ productId: GHOST, name: null, ticketCount: 1, waitingSeconds: 31 * 86_400 }]);
  });
});
