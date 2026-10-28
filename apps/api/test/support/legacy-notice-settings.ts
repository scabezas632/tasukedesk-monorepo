import type { INestApplicationContext } from '@nestjs/common';
import { ConfigureAcknowledgement } from '../../src/products/application/acknowledgement-settings.js';
import { ConfigureEscalationNotice } from '../../src/products/application/escalation-notice-settings.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { TEST_TENANT_ID } from './tenant.js';

/** An administrator of the product as the legacy write path asks for one (the policy reads the actor's memberships only). */
const legacyAdminOf = (productId: string): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad01',
  tenantAdmin: false,
  memberships: [{ productId, role: 'PRODUCT_ADMIN' }],
  teamIds: [],
});

/**
 * Writes the acknowledgement or escalation-notice setting of a product the way a release before ADR-0085 §9 did. Their PUT endpoints are gone (410), but the
 * rollout to the pre-created rules still reads what products stored then, so tests that cover it seed the old setting through its kept use case.
 */
export async function configureLegacyNotice(
  app: Pick<INestApplicationContext, 'get'>,
  kind: 'acknowledgement' | 'escalationNotice',
  productId: string,
  settings: { readonly enabled: boolean; readonly template: string | null },
): Promise<void> {
  const command = { actor: legacyAdminOf(productId), productId, ...settings };
  const result = kind === 'acknowledgement' ? await app.get(ConfigureAcknowledgement).execute(command) : await app.get(ConfigureEscalationNotice).execute(command);
  if (result.isErr()) throw result.unwrapErr();
}
