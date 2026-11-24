import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import {
  InvalidTopicDataError,
  TopicArchivedError,
  TopicDepthExceededError,
  TopicHasActiveChildrenError,
  TopicHasChildrenError,
  TopicMoveCycleError,
  TopicNameTakenError,
  TopicNotFoundError,
  TopicParentArchivedError,
  TopicParentNotAvailableError,
} from '../topic.errors.js';
import { MAX_TOPIC_DEPTH, TopicTree, topicNameKey } from '../topic-tree.js';
import type { TopicTreeSnapshot } from '../topic-tree.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aTree = (): TopicTree => expectOk(TopicTree.plant(PRODUCT));
const add = (tree: TopicTree, name: string, parentTopicId: string | null = null): string => expectOk(tree.addTopic({ name, parentTopicId }, ctx()));
const eventsOf = (tree: TopicTree) => tree.peekEvents().map((e) => [e.type, e.payload]);
const forget = (tree: TopicTree): void => tree.acknowledgeEvents(tree.peekEvents());

/** A tree with the chain "Mobile › Login › Android" and a second root "Web". */
function aChain(): { tree: TopicTree; mobile: string; login: string; android: string; web: string } {
  const tree = aTree();
  const mobile = add(tree, 'Aplicación Mobile');
  const login = add(tree, 'Problema de Login', mobile);
  const android = add(tree, 'Android', login);
  const web = add(tree, 'Portal Web');
  forget(tree);
  return { tree, mobile, login, android, web };
}

describe('TopicTree (ADR-0042: the topics of a product as one tree of up to three levels)', () => {
  it('allows three levels, a platform constant', () => {
    expect(MAX_TOPIC_DEPTH).toBe(3);
  });

  describe('plant', () => {
    it('is an empty tree of the product, at version 0, recording nothing', () => {
      const tree = aTree();
      expect(tree.toSnapshot()).toEqual({ id: PRODUCT, version: 0, topics: [] });
      expect(tree.productId).toBe(PRODUCT);
      expect(tree.peekEvents()).toEqual([]);
    });

    it('refuses a product id that is not a UUID', () => {
      expect(expectErr(TopicTree.plant('ibu'), InvalidTopicDataError).field).toBe('productId');
    });
  });

  describe('addTopic', () => {
    it('adds a root topic and records its id, product and (null) parent, never its name', () => {
      const tree = aTree();
      const id = add(tree, '  Facturación ');
      expect(tree.toSnapshot().topics).toEqual([{ id, parentTopicId: null, name: 'Facturación', archived: false }]);
      expect(eventsOf(tree)).toEqual([['products.topic-added', { productId: PRODUCT, topicId: id, parentTopicId: null }]]);
      expect(tree.peekEvents()[0]).toMatchObject({ aggregateType: 'TopicTree', aggregateId: PRODUCT, productId: PRODUCT });
    });

    it('adds a child under an active topic, one level deeper', () => {
      const tree = aTree();
      const parent = add(tree, 'Aplicación Mobile');
      forget(tree);
      const child = add(tree, 'Problema de Login', parent);
      expect(tree.depthOf(parent)).toBe(1);
      expect(tree.depthOf(child)).toBe(2);
      expect(eventsOf(tree)).toEqual([['products.topic-added', { productId: PRODUCT, topicId: child, parentTopicId: parent }]]);
    });

    it('accepts a third level and refuses a fourth', () => {
      const { tree, android } = aChain();
      expect(tree.depthOf(android)).toBe(3);
      expectErr(tree.addTopic({ name: 'Versión 14', parentTopicId: android }, ctx()), TopicDepthExceededError);
      expect(tree.peekEvents()).toEqual([]);
    });

    it.each([
      ['an unknown parent', () => GHOST],
      ['an archived parent', (tree: TopicTree) => {
        const old = add(tree, 'Viejo');
        expectOk(tree.archiveTopic(old, ctx()));
        return old;
      }],
    ])('refuses %s', (_, parentOf) => {
      const tree = aTree();
      const parent = parentOf(tree);
      forget(tree);
      expectErr(tree.addTopic({ name: 'Hijo', parentTopicId: parent }, ctx()), TopicParentNotAvailableError);
      expect(tree.peekEvents()).toEqual([]);
    });

    it.each([
      ['a blank name', '   '],
      ['a name over 100 characters', 'x'.repeat(101)],
    ])('refuses %s', (_, name) => {
      expect(expectErr(aTree().addTopic({ name, parentTopicId: null }, ctx()), InvalidTopicDataError).field).toBe('name');
    });

    describe('a name is unique among ACTIVE siblings (ADR-0042, replacing "unique in the product")', () => {
      it('refuses the name of an active sibling, whatever its letter case or Unicode form', () => {
        const tree = aTree();
        const mobile = add(tree, 'Aplicación Mobile');
        add(tree, 'Acceso', mobile);
        expectErr(tree.addTopic({ name: 'ACCESO', parentTopicId: mobile }, ctx()), TopicNameTakenError);
        expectErr(tree.addTopic({ name: 'aplicación mobile', parentTopicId: null }, ctx()), TopicNameTakenError);
      });

      it('lets the same name live under two different parents, and as a root', () => {
        const tree = aTree();
        const [mobile, web] = [add(tree, 'Aplicación Mobile'), add(tree, 'Portal Web')];
        add(tree, 'Acceso', mobile);
        add(tree, 'Acceso', web);
        add(tree, 'Acceso');
        expect(tree.toSnapshot().topics.filter((t) => t.name === 'Acceso')).toHaveLength(3);
      });

      it('lets an archived sibling free its name', () => {
        const tree = aTree();
        const old = add(tree, 'Acceso');
        expectOk(tree.archiveTopic(old, ctx()));
        add(tree, 'acceso');
      });
    });
  });

  describe('renameTopic', () => {
    it('renames and records the change without the name; the same name records nothing', () => {
      const { tree, login } = aChain();
      expectOk(tree.renameTopic(login, 'Acceso', ctx()));
      expect(tree.topic(login)?.name).toBe('Acceso');
      expect(eventsOf(tree)).toEqual([['products.topic-renamed', { productId: PRODUCT, topicId: login }]]);
      forget(tree);
      expectOk(tree.renameTopic(login, ' Acceso ', ctx()));
      expect(tree.peekEvents()).toEqual([]);
    });

    it('lets a topic change the letter case of its own name', () => {
      const { tree, login } = aChain();
      expectOk(tree.renameTopic(login, 'PROBLEMA DE LOGIN', ctx()));
      expect(tree.topic(login)?.name).toBe('PROBLEMA DE LOGIN');
    });

    it('refuses the name of an active sibling, but not the name of a topic elsewhere in the tree', () => {
      const { tree, mobile, login, web } = aChain();
      add(tree, 'Pagos', mobile);
      expectErr(tree.renameTopic(login, 'pagos', ctx()), TopicNameTakenError);
      expectErr(tree.renameTopic(web, 'Aplicación Mobile', ctx()), TopicNameTakenError);
      expectOk(tree.renameTopic(web, 'Android', ctx())); // a root and a third-level topic are not siblings
    });

    it('refuses an unknown topic, a blank name, and an archived topic (it is history)', () => {
      const { tree, android } = aChain();
      expectErr(tree.renameTopic(GHOST, 'X', ctx()), TopicNotFoundError);
      expect(expectErr(tree.renameTopic(android, ' ', ctx()), InvalidTopicDataError).field).toBe('name');
      expectOk(tree.archiveTopic(android, ctx()));
      expectErr(tree.renameTopic(android, 'iOS', ctx()), TopicArchivedError);
    });
  });

  describe('moveTopic (its subtree moves with it; ids never change)', () => {
    it('moves a topic with its subtree under another parent and records both parents', () => {
      const { tree, mobile, login, android, web } = aChain();
      expectOk(tree.moveTopic(login, web, ctx()));
      expect(tree.topic(login)?.parentTopicId).toBe(web);
      expect([tree.depthOf(login), tree.depthOf(android)]).toEqual([2, 3]);
      expect(tree.topic(android)?.parentTopicId).toBe(login);
      expect(eventsOf(tree)).toEqual([['products.topic-moved', { productId: PRODUCT, topicId: login, fromParentTopicId: mobile, toParentTopicId: web }]]);
    });

    it('moves a topic to the root (no parent), shortening its subtree', () => {
      const { tree, mobile, login, android } = aChain();
      expectOk(tree.moveTopic(login, null, ctx()));
      expect([tree.depthOf(login), tree.depthOf(android)]).toEqual([1, 2]);
      expect(eventsOf(tree)).toEqual([['products.topic-moved', { productId: PRODUCT, topicId: login, fromParentTopicId: mobile, toParentTopicId: null }]]);
    });

    it('does nothing, and records nothing, for the parent it already has', () => {
      const { tree, mobile, login } = aChain();
      expectOk(tree.moveTopic(login, mobile, ctx()));
      expect(tree.peekEvents()).toEqual([]);
    });

    it.each([
      ['under itself', (c: ReturnType<typeof aChain>) => [c.login, c.login]],
      ['under its child', (c: ReturnType<typeof aChain>) => [c.mobile, c.login]],
      ['under its grandchild', (c: ReturnType<typeof aChain>) => [c.mobile, c.android]],
    ])('refuses a move %s: it would make a cycle', (_, pick) => {
      const chain = aChain();
      const [topic, parent] = pick(chain) as [string, string];
      expectErr(chain.tree.moveTopic(topic, parent, ctx()), TopicMoveCycleError);
      expect(chain.tree.peekEvents()).toEqual([]);
    });

    it('refuses a move that would leave a leaf of the subtree deeper than three levels', () => {
      const { tree, login, web } = aChain();
      const help = add(tree, 'Ayuda', web);
      forget(tree);
      expectErr(tree.moveTopic(login, help, ctx()), TopicDepthExceededError); // login would be at 3, android at 4
      const lone = add(tree, 'Suelto');
      expectOk(tree.moveTopic(lone, help, ctx())); // a leaf fits at level 3
      expect(tree.depthOf(lone)).toBe(3);
    });

    it('counts archived descendants for the depth: restoring them later must not break the limit', () => {
      const { tree, login, android, web } = aChain();
      const help = add(tree, 'Ayuda', web);
      expectOk(tree.archiveTopic(android, ctx()));
      forget(tree);
      expectErr(tree.moveTopic(login, help, ctx()), TopicDepthExceededError);
    });

    it('refuses an unknown or archived parent, an unknown topic and an archived topic', () => {
      const { tree, login, android, web } = aChain();
      expectErr(tree.moveTopic(login, GHOST, ctx()), TopicParentNotAvailableError);
      expectOk(tree.archiveTopic(web, ctx()));
      expectErr(tree.moveTopic(login, web, ctx()), TopicParentNotAvailableError);
      expectErr(tree.moveTopic(GHOST, null, ctx()), TopicNotFoundError);
      expectOk(tree.archiveTopic(android, ctx()));
      expectErr(tree.moveTopic(android, null, ctx()), TopicArchivedError);
    });

    it('refuses a move next to an active sibling with the same name', () => {
      const { tree, login, web } = aChain();
      add(tree, 'problema de login', web);
      forget(tree);
      expectErr(tree.moveTopic(login, web, ctx()), TopicNameTakenError);
      expect(tree.peekEvents()).toEqual([]);
    });
  });

  describe('archiveTopic (a topic in use is archived, never deleted)', () => {
    it('archives a leaf and records it; archiving again records nothing', () => {
      const { tree, android } = aChain();
      expectOk(tree.archiveTopic(android, ctx()));
      expect(tree.topic(android)).toMatchObject({ name: 'Android', archived: true });
      expect(eventsOf(tree)).toEqual([['products.topic-archived', { productId: PRODUCT, topicId: android }]]);
      forget(tree);
      expectOk(tree.archiveTopic(android, ctx()));
      expect(tree.peekEvents()).toEqual([]);
    });

    it('refuses a topic with active children: they are archived or moved first', () => {
      const { tree, mobile, login, android } = aChain();
      expectErr(tree.archiveTopic(login, ctx()), TopicHasActiveChildrenError);
      expectOk(tree.archiveTopic(android, ctx()));
      expectOk(tree.archiveTopic(login, ctx())); // archived children do not hold their parent
      expectOk(tree.archiveTopic(mobile, ctx()));
    });

    it('refuses an unknown topic', () => {
      expectErr(aTree().archiveTopic(GHOST, ctx()), TopicNotFoundError);
    });
  });

  describe('deleteTopic (ADR-0115 §2: only a topic without children, active or archived)', () => {
    it('removes an active leaf and records it with its parent, by ids only', () => {
      const { tree, login, android } = aChain();
      expectOk(tree.deleteTopic(android, ctx()));
      expect(tree.topic(android)).toBeUndefined();
      expect(tree.subtreeOf(login)).toEqual([login]);
      expect(eventsOf(tree)).toEqual([['products.topic-deleted', { productId: PRODUCT, topicId: android, parentTopicId: login }]]);
    });

    it('removes an archived root, recording a null parent', () => {
      const { tree, web } = aChain();
      expectOk(tree.archiveTopic(web, ctx()));
      forget(tree);
      expectOk(tree.deleteTopic(web, ctx()));
      expect(tree.topics().map((t) => t.id)).not.toContain(web);
      expect(eventsOf(tree)).toEqual([['products.topic-deleted', { productId: PRODUCT, topicId: web, parentTopicId: null }]]);
    });

    it('refuses a topic with children, archived children included: there is no cascade', () => {
      const { tree, login, android } = aChain();
      expectErr(tree.deleteTopic(login, ctx()), TopicHasChildrenError);
      expectOk(tree.archiveTopic(android, ctx()));
      forget(tree);
      expectErr(tree.deleteTopic(login, ctx()), TopicHasChildrenError);
      expect(tree.topic(login)).toBeDefined();
      expect(tree.peekEvents()).toEqual([]);
    });

    it('refuses an unknown topic, and a topic already deleted', () => {
      const { tree, android } = aChain();
      expectErr(tree.deleteTopic(GHOST, ctx()), TopicNotFoundError);
      expectOk(tree.deleteTopic(android, ctx()));
      expectErr(tree.deleteTopic(android, ctx()), TopicNotFoundError);
    });

    it('frees the name: a sibling can take it after the delete', () => {
      const { tree, login, android } = aChain();
      expectOk(tree.deleteTopic(android, ctx()));
      expect(add(tree, 'Android', login)).not.toBe(android);
    });
  });

  describe('restoreTopic', () => {
    it('restores an archived topic and records it; restoring an active one records nothing', () => {
      const { tree, android } = aChain();
      expectOk(tree.archiveTopic(android, ctx()));
      forget(tree);
      expectOk(tree.restoreTopic(android, ctx()));
      expect(tree.topic(android)?.archived).toBe(false);
      expect(eventsOf(tree)).toEqual([['products.topic-restored', { productId: PRODUCT, topicId: android }]]);
      forget(tree);
      expectOk(tree.restoreTopic(android, ctx()));
      expect(tree.peekEvents()).toEqual([]);
    });

    it('needs an active parent', () => {
      const { tree, login, android } = aChain();
      expectOk(tree.archiveTopic(android, ctx()));
      expectOk(tree.archiveTopic(login, ctx()));
      expectErr(tree.restoreTopic(android, ctx()), TopicParentArchivedError);
      expectOk(tree.restoreTopic(login, ctx()));
      expectOk(tree.restoreTopic(android, ctx()));
    });

    it('refuses a topic whose name an active sibling took meanwhile, and an unknown topic', () => {
      const { tree, android, login } = aChain();
      expectOk(tree.archiveTopic(android, ctx()));
      add(tree, 'ANDROID', login);
      expectErr(tree.restoreTopic(android, ctx()), TopicNameTakenError);
      expectErr(tree.restoreTopic(GHOST, ctx()), TopicNotFoundError);
    });
  });

  describe('reads', () => {
    it('answers each topic with its depth, and the subtree of a topic (itself first, archived ones included)', () => {
      const { tree, mobile, login, android, web } = aChain();
      expectOk(tree.archiveTopic(android, ctx()));
      expect(tree.topics().map((t) => [t.id, t.depth])).toEqual([[mobile, 1], [login, 2], [android, 3], [web, 1]]);
      expect(tree.subtreeOf(mobile)).toEqual([mobile, login, android]);
      expect(tree.subtreeOf(web)).toEqual([web]);
      expect(tree.subtreeOf(GHOST)).toEqual([]);
    });

    it('says whether a topic is an active one of the tree', () => {
      const { tree, login, android } = aChain();
      expectOk(tree.archiveTopic(android, ctx()));
      expect([tree.isActive(login), tree.isActive(android), tree.isActive(GHOST)]).toEqual([true, false, false]);
    });
  });

  describe('fromSnapshot', () => {
    it('round-trips without sharing state', () => {
      const { tree } = aChain();
      const snapshot = { ...tree.toSnapshot(), version: 3 };
      const copy = TopicTree.fromSnapshot(snapshot);
      expect(copy.toSnapshot()).toEqual(snapshot);
      expect(copy.peekEvents()).toEqual([]);
      snapshot.topics[0]!.name = 'mutated';
      expect(copy.toSnapshot().topics[0]?.name).toBe('Aplicación Mobile');
    });

    // A stored tree that breaks the rules is corruption, never a business outcome: loading it throws, naming the rule and none of the data.
    const node = (id: string, parentTopicId: string | null, name: string, archived = false) => ({ id, parentTopicId, name, archived });
    const [A, B, C, D] = ['00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-00000000000b', '00000000-0000-7000-8000-00000000000c', '00000000-0000-7000-8000-00000000000d'];
    it.each([
      ['a duplicated id', [node(A, null, 'x'), node(A, null, 'y')], 'duplicated topic id'],
      ['a parent outside the tree', [node(A, GHOST, 'x')], 'parent outside the tree'],
      ['a cycle', [node(A, B, 'x'), node(B, A, 'y')], 'cycle'],
      ['a fourth level', [node(A, null, 'a'), node(B, A, 'b'), node(C, B, 'c'), node(D, C, 'd')], 'deeper than'],
      ['an active topic under an archived parent', [node(A, null, 'a', true), node(B, A, 'b')], 'archived parent'],
      ['two active siblings with one name', [node(A, null, 'Acceso'), node(B, null, 'ACCESO')], 'sibling name'],
    ])('refuses %s', (_, topics, rule) => {
      const snapshot: TopicTreeSnapshot = { id: PRODUCT, version: 1, topics };
      expect(() => TopicTree.fromSnapshot(snapshot)).toThrow(rule);
      try {
        TopicTree.fromSnapshot(snapshot);
      } catch (error) {
        expect(String(error)).not.toMatch(/Acceso|ACCESO/);
      }
    });
  });

  describe('names', () => {
    // The limit is 100 characters as a person reads them: the Unicode form of an accent (one code point or two) must not change the verdict.
    it.each([
      ['exactly 100 characters', 'x'.repeat(100), true],
      ['101 characters', 'x'.repeat(101), false],
      ['100 accented letters written with combining accents (200 code units)', 'e\u0301'.repeat(100), true],
      ['101 accented letters written with combining accents', 'e\u0301'.repeat(101), false],
      ['100 characters plus surrounding blanks', `  ${'x'.repeat(100)}  `, true],
      // Product decision (2026-10-09): characters (code points of the NFC form), as the wire schema counts them. A character outside the BMP counts one.
      ['100 characters outside the BMP (200 code units)', '\u{1F600}'.repeat(100), true],
      ['101 characters outside the BMP', '\u{1F600}'.repeat(101), false],
    ])('on add and rename, a name of %s is accepted: %s', (_, name, accepted) => {
      expect(aTree().addTopic({ name, parentTopicId: null }, ctx()).isOk()).toBe(accepted);
      const { tree, login } = aChain();
      expect(tree.renameTopic(login, name, ctx()).isOk()).toBe(accepted);
    });

    it('keeps the name in one Unicode form (composed), whichever way the accent was typed', () => {
      const tree = aTree();
      const id = add(tree, 'Facturacio\u0301n');
      expect(tree.topic(id)?.name).toBe('Facturación');
    });

    it.each([
      ['letter case', 'Facturación', 'FACTURACIÓN'],
      ['surrounding blanks', ' Acceso ', 'acceso'],
      ['the form of an accent (composed or combined)', 'Facturación', 'Facturacio\u0301n'],
    ])('topicNameKey ignores %s', (_, a, b) => {
      expect(topicNameKey(a)).toBe(topicNameKey(b));
    });

    it('topicNameKey keeps real differences, accents included', () => {
      expect(topicNameKey('Facturación')).not.toBe(topicNameKey('Facturacion'));
    });
  });

  describe('field rules (ADR-0118 §4: a topic may fix the rule of a custom field)', () => {
    const FIELD = '00000000-0000-7000-8000-00000000f001';
    const OTHER = '00000000-0000-7000-8000-00000000f002';

    it('sets a rule on a topic, replacing the one it had, and records ids and the rule only', () => {
      const { tree, login } = aChain();
      expectOk(tree.setFieldRule(login, FIELD, 'REQUIRED', ctx()));
      expectOk(tree.setFieldRule(login, FIELD, 'HIDDEN', ctx()));
      expect(tree.topic(login)?.fieldRules).toEqual([{ fieldId: FIELD, rule: 'HIDDEN' }]);
      expect(eventsOf(tree)).toEqual([
        ['products.topic-field-rule-set', { productId: PRODUCT, topicId: login, fieldId: FIELD, from: null, to: 'REQUIRED' }],
        ['products.topic-field-rule-set', { productId: PRODUCT, topicId: login, fieldId: FIELD, from: 'REQUIRED', to: 'HIDDEN' }],
      ]);
    });

    it('is idempotent: the rule the topic already has records nothing', () => {
      const { tree, login } = aChain();
      expectOk(tree.setFieldRule(login, FIELD, 'REQUIRED', ctx()));
      forget(tree);
      expectOk(tree.setFieldRule(login, FIELD, 'REQUIRED', ctx()));
      expect(tree.peekEvents()).toEqual([]);
    });

    it('refuses an unknown topic, an archived one and a rule outside the fixed set', () => {
      const { tree, android } = aChain();
      expectErr(tree.setFieldRule(GHOST, FIELD, 'REQUIRED', ctx()), TopicNotFoundError);
      expect(expectErr(tree.setFieldRule(android, FIELD, 'SOMETIMES', ctx()), InvalidTopicDataError).field).toBe('rule');
      expectOk(tree.archiveTopic(android, ctx()));
      expectErr(tree.setFieldRule(android, FIELD, 'REQUIRED', ctx()), TopicArchivedError);
    });

    it('clears a rule back to inheriting, idempotently; a topic with no rule left has none', () => {
      const { tree, login } = aChain();
      expectOk(tree.setFieldRule(login, FIELD, 'REQUIRED', ctx()));
      forget(tree);
      expectOk(tree.clearFieldRule(login, FIELD, ctx()));
      expectOk(tree.clearFieldRule(login, FIELD, ctx()));
      expect(tree.topic(login)?.fieldRules).toBeUndefined();
      expect(eventsOf(tree)).toEqual([['products.topic-field-rule-cleared', { productId: PRODUCT, topicId: login, fieldId: FIELD }]]);
      expectErr(tree.clearFieldRule(GHOST, FIELD, ctx()), TopicNotFoundError);
    });

    it('drops the rules of a field from every topic, archived ones included, recording how many', () => {
      const { tree, mobile, login, web } = aChain();
      expectOk(tree.setFieldRule(mobile, FIELD, 'REQUIRED', ctx()));
      expectOk(tree.setFieldRule(login, FIELD, 'HIDDEN', ctx()));
      expectOk(tree.setFieldRule(login, OTHER, 'OPTIONAL', ctx()));
      expectOk(tree.setFieldRule(web, FIELD, 'OPTIONAL', ctx()));
      expectOk(tree.archiveTopic(web, ctx()));
      forget(tree);
      tree.dropFieldRules(FIELD, ctx());
      expect(tree.topic(mobile)?.fieldRules).toBeUndefined();
      expect(tree.topic(login)?.fieldRules).toEqual([{ fieldId: OTHER, rule: 'OPTIONAL' }]);
      expect(tree.topic(web)?.fieldRules).toBeUndefined();
      expect(eventsOf(tree)).toEqual([['products.topic-field-rules-dropped', { productId: PRODUCT, fieldId: FIELD, count: 3 }]]);
      forget(tree);
      tree.dropFieldRules(FIELD, ctx());
      expect(tree.peekEvents()).toEqual([]);
    });

    it('moves the rules of a field to another field on every topic, archived ones included, recording nothing (ADR-0120 §5)', () => {
      const { tree, mobile, login, web } = aChain();
      expectOk(tree.setFieldRule(mobile, FIELD, 'REQUIRED', ctx()));
      expectOk(tree.setFieldRule(login, FIELD, 'HIDDEN', ctx()));
      expectOk(tree.setFieldRule(login, OTHER, 'OPTIONAL', ctx()));
      expectOk(tree.setFieldRule(web, OTHER, 'REQUIRED', ctx()));
      expectOk(tree.setFieldRule(web, FIELD, 'HIDDEN', ctx()));
      expectOk(tree.archiveTopic(web, ctx()));
      forget(tree);
      expect(tree.moveFieldRules(FIELD, OTHER)).toBe(3);
      expect(tree.topic(mobile)?.fieldRules).toEqual([{ fieldId: OTHER, rule: 'REQUIRED' }]);
      expect(tree.topic(login)?.fieldRules).toEqual([{ fieldId: OTHER, rule: 'OPTIONAL' }]); // a topic that already had a rule for OTHER keeps it
      expect(tree.topic(web)?.fieldRules).toEqual([{ fieldId: OTHER, rule: 'REQUIRED' }]);
      expect(tree.peekEvents()).toEqual([]);
      expect(tree.moveFieldRules(FIELD, OTHER)).toBe(0);
      expect(() => TopicTree.fromSnapshot(tree.toSnapshot())).not.toThrow();
    });

    it('keeps the rules of a topic when it is archived and restored (§4)', () => {
      const { tree, web } = aChain();
      expectOk(tree.setFieldRule(web, FIELD, 'REQUIRED', ctx()));
      expectOk(tree.archiveTopic(web, ctx()));
      expectOk(tree.restoreTopic(web, ctx()));
      expect(tree.topic(web)?.fieldRules).toEqual([{ fieldId: FIELD, rule: 'REQUIRED' }]);
    });

    it('round-trips rules through a snapshot and refuses a topic with two rules for one field', () => {
      const { tree, login } = aChain();
      expectOk(tree.setFieldRule(login, FIELD, 'REQUIRED', ctx()));
      const snapshot = tree.toSnapshot();
      expect(TopicTree.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
      const twice = {
        ...snapshot,
        topics: snapshot.topics.map((t) => (t.id === login ? { ...t, fieldRules: [{ fieldId: FIELD, rule: 'REQUIRED' as const }, { fieldId: FIELD, rule: 'HIDDEN' as const }] } : t)),
      };
      expect(() => TopicTree.fromSnapshot(twice)).toThrow(/invariants/);
    });
  });
});
