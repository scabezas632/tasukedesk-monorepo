import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidWorkflowDataError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from '../workflow.errors.js';
import { StatusCatalog } from '../status-catalog.js';
import { Workflow } from '../workflow.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000dd';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const NO_ESCALATIONS = ['NO_OPEN_ESCALATIONS'];
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } });

const world = () => {
  const { catalog, ids } = StatusCatalog.seed(PRODUCT, ctx());
  return { catalog, ids };
};
const publish = (transitions: Array<Record<string, unknown>>, catalog: StatusCatalog, number = 1, productId = PRODUCT) =>
  Workflow.publish({ productId, number, transitions: transitions as never }, catalog, ctx());

describe('Workflow (ADR-0002, ADR-0020: a versioned graph of statuses; modeling and invariants only, ticketing evaluates it)', () => {
  describe('publish', () => {
    it('stores the version with its transitions, filling in what the admin left out, and records it without any name', () => {
      const { catalog, ids } = world();
      const workflow = expectOk(publish([{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS }], catalog, 2));
      expect(workflow.toSnapshot()).toMatchObject({
        productId: PRODUCT,
        number: 2,
        publishedAt: new Date('2026-01-01T00:00:00.000Z'),
        transitions: [{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: [] }],
      });
      expect(workflow.peekEvents().map((e) => [e.type, e.payload, e.aggregateType, e.productId])).toEqual([
        ['products.workflow-version-published', { productId: PRODUCT, workflowId: workflow.id, from: 1, to: 2 }, 'Workflow', PRODUCT],
      ]);
    });

    it('records the first version as coming from nothing', () => {
      const { catalog, ids } = world();
      const workflow = expectOk(publish([{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS }], catalog, 1));
      expect(workflow.peekEvents()[0]?.payload).toMatchObject({ from: null, to: 1 });
    });

    it('keeps the conditions as data: who may run it by role, as assignee only, or as member of given teams', () => {
      const { catalog, ids } = world();
      const conditions = { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: [TEAM] };
      const workflow = expectOk(publish([{ fromStatusId: ids.IN_PROGRESS, toStatusId: ids.INTERNAL_REVIEW, conditions }], catalog));
      expect(workflow.toSnapshot().transitions[0]?.conditions).toEqual(conditions);
    });

    it.each([
      ['no transitions at all', [], 'transitions'],
      ['a transition from a status to itself', [{ fromStatusId: 'NEW', toStatusId: 'NEW' }], 'transitions'],
      ['the same transition twice', [{ fromStatusId: 'NEW', toStatusId: 'IN_PROGRESS' }, { fromStatusId: 'NEW', toStatusId: 'IN_PROGRESS' }], 'transitions'],
      ['a status id that is not a UUID', [{ fromStatusId: 'nuevo', toStatusId: 'IN_PROGRESS' }], 'transitions'],
      ['a role outside ProductRole', [{ fromStatusId: 'NEW', toStatusId: 'IN_PROGRESS', conditions: { minimumRole: 'ROOT' } }], 'conditions'],
      ['a team id that is not a UUID', [{ fromStatusId: 'NEW', toStatusId: 'IN_PROGRESS', conditions: { teamIds: ['help desk'] } }], 'conditions'],
      ['the same team twice', [{ fromStatusId: 'NEW', toStatusId: 'IN_PROGRESS', conditions: { teamIds: [TEAM, TEAM] } }], 'conditions'],
      ['a validator that does not exist', [{ fromStatusId: 'NEW', toStatusId: 'IN_PROGRESS', validators: ['ALWAYS_TRUE'] }], 'validators'],
    ])('rejects %s', (_, transitions, field) => {
      const { catalog, ids } = world();
      const resolved = transitions.map((t) => ({ ...t, fromStatusId: ids[t.fromStatusId as keyof typeof ids] ?? t.fromStatusId, toStatusId: ids[t.toStatusId as keyof typeof ids] ?? t.toStatusId }));
      const error = expectErr(publish(resolved, catalog), InvalidWorkflowDataError);
      expect(error.field).toBe(field);
    });

    it.each([
      ['a version number of zero', 0, PRODUCT, 'number'],
      ['a fractional version number', 1.5, PRODUCT, 'number'],
      ['a product id that is not a UUID', 1, 'ibu', 'productId'],
    ])('rejects %s', (_, number, productId, field) => {
      const { catalog, ids } = world();
      expect(expectErr(publish([{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS }], catalog, number, productId), InvalidWorkflowDataError).field).toBe(field);
    });

    it('rejects a transition that points at a status that does not exist or is archived, from or to', () => {
      const { catalog, ids } = world();
      const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      for (const transition of [
        { fromStatusId: GHOST, toStatusId: ids.IN_PROGRESS },
        { fromStatusId: ids.NEW, toStatusId: GHOST },
        { fromStatusId: extra, toStatusId: ids.IN_PROGRESS },
        { fromStatusId: ids.NEW, toStatusId: extra },
      ]) expectErr(publish([transition], catalog), TransitionStatusNotAvailableError);
    });
  });

  // Golden rule 6: a ticket cannot move to SOLVED while it has open escalations. Ticketing evaluates the validator; the
  // workflow refuses to exist without it on every way in.
  describe('golden rule 6: every transition into a SOLVED status carries the open-escalations validator', () => {
    it.each([
      ['from IN_PROGRESS', 'IN_PROGRESS'],
      ['from WAITING_CUSTOMER', 'WAITING_CUSTOMER'],
      ['from CLOSED (a reopening backwards still lands in SOLVED)', 'CLOSED'],
    ] as const)('refuses a transition %s without it', (_, from) => {
      const { catalog, ids } = world();
      expectErr(publish([{ fromStatusId: ids[from], toStatusId: ids.SOLVED }], catalog), SolvedTransitionRequiresValidatorError);
    });

    it('accepts it with the validator, and the validator is allowed elsewhere too', () => {
      const { catalog, ids } = world();
      const workflow = expectOk(publish([
        { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.SOLVED, validators: NO_ESCALATIONS },
        { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.WAITING_CUSTOMER, validators: NO_ESCALATIONS },
      ], catalog));
      expect(workflow.toSnapshot().transitions.map((t) => t.validators)).toEqual([['NO_OPEN_ESCALATIONS'], ['NO_OPEN_ESCALATIONS']]);
    });

    it('does not ask for it on a transition that does not end in SOLVED', () => {
      const { catalog, ids } = world();
      expectOk(publish([{ fromStatusId: ids.SOLVED, toStatusId: ids.CLOSED }, { fromStatusId: ids.SOLVED, toStatusId: ids.IN_PROGRESS }], catalog));
    });

    it('decides by the CATEGORY of the target, not by its name: a second SOLVED status needs it too', () => {
      const { catalog, ids } = world();
      const duplicate = expectOk(catalog.addStatus({ name: 'Cerrado por el cliente', category: 'SOLVED' }, ctx()));
      expectErr(publish([{ fromStatusId: ids.IN_PROGRESS, toStatusId: duplicate }], catalog), SolvedTransitionRequiresValidatorError);
    });
  });

  describe('seedDefault: the simple flow of ADR-0020, version 1', () => {
    const names = (catalog: StatusCatalog) => new Map(catalog.toSnapshot().statuses.map((s) => [s.id, s.name]));

    it('has exactly the eleven transitions of the ADR, nothing else', () => {
      const { catalog, ids } = world();
      const workflow = Workflow.seedDefault(PRODUCT, ids, catalog, ctx());
      const label = names(catalog);
      expect(workflow.toSnapshot().transitions.map((t) => [label.get(t.fromStatusId), label.get(t.toStatusId)])).toEqual([
        ['Nuevo', 'En progreso'],
        ['En progreso', 'Esperando cliente'],
        ['Esperando cliente', 'En progreso'],
        ['En progreso', 'En revisión interna'],
        ['En revisión interna', 'En progreso'],
        ['En revisión interna', 'Pendiente de comunicar'],
        ['Pendiente de comunicar', 'En progreso'],
        ['Pendiente de comunicar', 'Resuelto'],
        ['En progreso', 'Resuelto'],
        ['Resuelto', 'En progreso'],
        ['Resuelto', 'Cerrado'],
      ]);
    });

    it('carries the open-escalations validator on every way into Resuelto and on nothing else', () => {
      const { catalog, ids } = world();
      const transitions = Workflow.seedDefault(PRODUCT, ids, catalog, ctx()).toSnapshot().transitions;
      const guarded = transitions.filter((t) => t.validators.length > 0);
      expect(guarded.map((t) => t.toStatusId)).toEqual([ids.SOLVED, ids.SOLVED]);
      expect(guarded.every((t) => t.validators[0] === 'NO_OPEN_ESCALATIONS')).toBe(true);
    });

    it('is version 1, published by the actor of the context, with no conditions', () => {
      const { catalog, ids } = world();
      const workflow = Workflow.seedDefault(PRODUCT, ids, catalog, ctx());
      expect(workflow.toSnapshot()).toMatchObject({ productId: PRODUCT, number: 1 });
      expect(workflow.toSnapshot().transitions.every((t) => t.conditions.minimumRole === null && !t.conditions.assigneeOnly && t.conditions.teamIds.length === 0)).toBe(true);
      expect(workflow.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.workflow-version-published', { productId: PRODUCT, workflowId: workflow.id, from: null, to: 1 }]]);
    });
  });

  it('is immutable once published: a snapshot is a copy, and a loaded version offers no way to change it', () => {
    const { catalog, ids } = world();
    const workflow = expectOk(publish([{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS }], catalog));
    const snapshot = workflow.toSnapshot();
    snapshot.transitions[0]!.validators.push('NO_OPEN_ESCALATIONS');
    snapshot.transitions.length = 0;
    expect(workflow.toSnapshot().transitions).toHaveLength(1);
    expect(workflow.toSnapshot().transitions[0]?.validators).toEqual([]);
    const copy = Workflow.fromSnapshot({ ...workflow.toSnapshot(), version: 1 });
    expect(copy.toSnapshot()).toEqual({ ...workflow.toSnapshot(), version: 1 });
    expect(Object.getOwnPropertyNames(Workflow.prototype).filter((name) => /^(set|add|remove|change|update|replace)/.test(name))).toEqual([]);
  });
});
