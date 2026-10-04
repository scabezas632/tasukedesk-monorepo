import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidTopicDataError, TopicArchivedError } from '../topic.errors.js';
import { Topic, topicNameKey } from '../topic.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } });
const aTopic = (name = 'Facturación'): Topic => expectOk(Topic.create({ productId: PRODUCT, name }, ctx()));
const eventsOf = (topic: Topic) => topic.peekEvents().map((e) => [e.type, e.payload]);

describe('Topic (ADR-0020: a flat per-product subject list; not a StatusCategory)', () => {
  describe('create', () => {
    it('is an active topic of the product, recording its id and product but never its name', () => {
      const topic = aTopic('  Facturación ');
      expect(topic.toSnapshot()).toEqual({ id: topic.id, version: 0, productId: PRODUCT, name: 'Facturación', archived: false });
      expect(eventsOf(topic)).toEqual([['products.topic-added', { productId: PRODUCT, topicId: topic.id }]]);
      expect(topic.peekEvents()[0]).toMatchObject({ aggregateType: 'Topic', aggregateId: topic.id, productId: PRODUCT });
    });

    it.each([
      ['a blank name', { productId: PRODUCT, name: '   ' }, 'name'],
      ['a name over 100 characters', { productId: PRODUCT, name: 'x'.repeat(101) }, 'name'],
      ['a product id that is not a UUID', { productId: 'ibu', name: 'Acceso' }, 'productId'],
    ])('rejects %s', (_, input, field) => {
      expect(expectErr(Topic.create(input, ctx()), InvalidTopicDataError).field).toBe(field);
    });

    // The limit is 100 characters as a person reads them: the Unicode form of an accent (one code point or two) must not change the verdict.
    it.each([
      ['exactly 100 characters', 'x'.repeat(100), true],
      ['101 characters', 'x'.repeat(101), false],
      ['100 accented letters written with combining accents (200 code units)', 'é'.repeat(100), true],
      ['101 accented letters written with combining accents', 'é'.repeat(101), false],
      ['100 characters plus surrounding blanks', `  ${'x'.repeat(100)}  `, true],
    ])('on create and rename, a name of %s is accepted: %s', (_, name, accepted) => {
      expect(Topic.create({ productId: PRODUCT, name }, ctx()).isOk()).toBe(accepted);
      const renamed = aTopic().rename(name, ctx());
      expect(renamed.isOk()).toBe(accepted);
      if (!accepted) expect(expectErr(renamed, InvalidTopicDataError).field).toBe('name');
    });

    it('keeps the name in one Unicode form (composed), whichever way the accent was typed', () => {
      expect(aTopic('Facturación').toSnapshot().name).toBe('Facturación');
      const renamed = aTopic();
      expectOk(renamed.rename('Cobranzá', ctx()));
      expect(renamed.toSnapshot().name).toBe('Cobranzá');
    });
  });

  describe('rename', () => {
    it('renames and records the change without the name', () => {
      const topic = aTopic();
      topic.acknowledgeEvents(topic.peekEvents());
      expectOk(topic.rename('Cobros', ctx()));
      expect(topic.toSnapshot().name).toBe('Cobros');
      expect(eventsOf(topic)).toEqual([['products.topic-renamed', { productId: PRODUCT, topicId: topic.id }]]);
    });

    it('does nothing for the name it already has', () => {
      const topic = aTopic();
      topic.acknowledgeEvents(topic.peekEvents());
      expectOk(topic.rename(' Facturación ', ctx()));
      expect(topic.peekEvents()).toEqual([]);
    });

    it('rejects a blank name, and renaming an archived topic (it is history)', () => {
      const topic = aTopic();
      expect(expectErr(topic.rename(' ', ctx()), InvalidTopicDataError).field).toBe('name');
      expectOk(topic.archive(ctx()));
      expectErr(topic.rename('Cobros', ctx()), TopicArchivedError);
    });
  });

  describe('archive (a topic in use is archived, never deleted)', () => {
    it('archives it, keeping it as it was otherwise, and records it', () => {
      const topic = aTopic();
      topic.acknowledgeEvents(topic.peekEvents());
      expectOk(topic.archive(ctx()));
      expect(topic.toSnapshot()).toMatchObject({ name: 'Facturación', archived: true });
      expect(eventsOf(topic)).toEqual([['products.topic-archived', { productId: PRODUCT, topicId: topic.id }]]);
    });

    it('is idempotent: archiving an archived topic records nothing', () => {
      const topic = aTopic();
      expectOk(topic.archive(ctx()));
      topic.acknowledgeEvents(topic.peekEvents());
      expectOk(topic.archive(ctx()));
      expect(topic.peekEvents()).toEqual([]);
    });
  });

  it('round-trips through a snapshot without sharing state', () => {
    const topic = aTopic();
    const snapshot = { ...topic.toSnapshot(), version: 3 };
    const copy = Topic.fromSnapshot(snapshot);
    expect(copy.toSnapshot()).toEqual(snapshot);
    expect(copy.peekEvents()).toEqual([]);
    expect(copy.productId).toBe(PRODUCT);
  });

  describe('topicNameKey (what makes two names "the same topic")', () => {
    it.each([
      ['letter case', 'Facturación', 'FACTURACIÓN'],
      ['surrounding blanks', ' Acceso ', 'acceso'],
      ['the form of an accent (composed or combined)', 'Facturación', 'Facturación'],
    ])('ignores %s', (_, a, b) => {
      expect(topicNameKey(a)).toBe(topicNameKey(b));
    });

    it('keeps real differences, accents included: "Facturación" and "Facturacion" are written differently', () => {
      expect(topicNameKey('Facturación')).not.toBe(topicNameKey('Facturacion'));
    });
  });
});
