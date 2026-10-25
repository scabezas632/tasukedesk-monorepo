import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCannedResponseRepository } from '../../../../test/fakes/in-memory-canned-response.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CannedResponse } from '../../domain/canned-response.js';
import type { CannedResponseOwner } from '../../domain/canned-response.js';
import { CannedResponsesAutomationQuickReplyDirectory } from '../automation-quick-reply.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/** ADR-0085 §3: a rule's note takes only an ACTIVE quick reply of the PRODUCT scope of its own product. */
describe('CannedResponsesAutomationQuickReplyDirectory', () => {
  it('says yes only for an active product reply of that product', async () => {
    const replies = new InMemoryCannedResponseRepository();
    const reply = async (owner: CannedResponseOwner, productId = PRODUCT, archived = false): Promise<string> => {
      const created = expectOk(CannedResponse.create({ productId, owner, usage: 'ANY', title: `R ${ctx().nextId()}`, shortcut: null, topicIds: [], text: 'Hola' }, ctx()));
      if (archived) expectOk(created.archive(ctx()));
      expectOk(await replies.save(created));
      return created.id;
    };
    const [product, archived, team, personal, foreign] = [
      await reply({ scope: 'PRODUCT' }),
      await reply({ scope: 'PRODUCT' }, PRODUCT, true),
      await reply({ scope: 'TEAM', teamId: TEAM }),
      await reply({ scope: 'PERSONAL', agentId: ADA }),
      await reply({ scope: 'PRODUCT' }, OTHER_PRODUCT),
    ];
    const directory = new CannedResponsesAutomationQuickReplyDirectory(replies);
    expect(await directory.isProductReplyOf(PRODUCT, product.toUpperCase())).toBe(true);
    for (const id of [archived, team, personal, foreign, 'not-an-id']) expect(await directory.isProductReplyOf(PRODUCT, id)).toBe(false);
    // The text a rule's note takes when it runs: only of such a reply, never of a team's, a personal or an archived one (golden rule 1: only ever a note).
    expect((await directory.productReplyTextOf(PRODUCT, product)).unwrap()).toBe('Hola');
    for (const id of [archived, team, personal, foreign, 'not-an-id']) expect((await directory.productReplyTextOf(PRODUCT, id)).isNone()).toBe(true);
  });
});
