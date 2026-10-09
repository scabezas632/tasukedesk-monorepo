import { addTopicRequestSchema, MAX_TOPIC_DEPTH as WIRE_MAX_TOPIC_DEPTH, renameTopicRequestSchema, topicSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_TOPIC_DEPTH, TopicTree } from '../src/products/domain/topic-tree.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers they check are written twice. This is the gate between them: each limit is the same on
 * both sides of the boundary, so a request the schema lets in is never refused by the domain for its size alone (a 422 the contract did not announce), nor does the schema
 * refuse what the domain would take.
 */
describe('the limits of the topics contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;
  const names: ReadonlyArray<readonly [string, boolean, string]> = [
    [text(100), true, '100'],
    [text(101), false, '101'],
    [padded(text(100)), true, 'padded 100'],
    [padded(text(101)), false, 'padded 101'],
    ['   ', false, 'blank'],
    // The name is kept in NFC: 101 decomposed characters that compose to 100 are a name, and the contract measures it the same way.
    [`${text(99)}é`, true, '100 once composed'],
    [`${text(100)}é`, false, '101 once composed'],
  ];

  it('name when adding: 100 characters, and not one more, padded, decomposed or not; blank is refused by both', () => {
    for (const [value, accepted, label] of names) {
      expect(TopicTree.plant(PRODUCT).unwrap().addTopic({ name: value, parentTopicId: null }, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(addTopicRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
    }
  });

  it('name when renaming: the same limit', () => {
    for (const [value, accepted, label] of names) {
      const tree = TopicTree.plant(PRODUCT).unwrap();
      const topicId = tree.addTopic({ name: 'Facturación', parentTopicId: null }, ctx).unwrap();
      expect(tree.renameTopic(topicId, value, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(renameTopicRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
    }
  });

  it('depth: the levels a read may answer are the levels the domain allows (ADR-0042)', () => {
    expect(WIRE_MAX_TOPIC_DEPTH).toBe(MAX_TOPIC_DEPTH);
    const row = { id: PRODUCT, productId: PRODUCT, parentTopicId: null, name: 'x', archived: false };
    expect(topicSchema.safeParse({ ...row, depth: MAX_TOPIC_DEPTH }).success).toBe(true);
    expect(topicSchema.safeParse({ ...row, depth: MAX_TOPIC_DEPTH + 1 }).success).toBe(false);
  });
});
