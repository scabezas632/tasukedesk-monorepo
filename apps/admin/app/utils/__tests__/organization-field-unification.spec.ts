import { describe, expect, it } from 'vitest';
import type { CustomFieldCatalog, CustomFieldUnification } from '@tasuke/sdk';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { archivedFields } from '../custom-fields';
import { anyUnificationRunning, isUnifyingField, unificationFailureKey, unificationProgressOf, unificationReasonKey } from '../organization-field-unification';

const aUnification = (overrides: Partial<CustomFieldUnification> = {}): CustomFieldUnification => ({
  id: 'u1',
  productId: 'p1',
  localFieldId: 'f1',
  status: 'RUNNING',
  ticketsAtStart: 10,
  rewritten: { tickets: 4, topicRules: 0, conditions: 0, automationRules: 0 },
  startedAt: '2026-11-24T10:00:00.000Z',
  completedAt: null,
  failureReason: null,
  failedAt: null,
  ...overrides,
});

describe('organization field unification in words (ADR-0120 §5, §12)', () => {
  it('says every refusal in words, with a key es.json has', () => {
    for (const reason of ['KEY', 'TYPE', 'FILL', 'SOURCE', 'TRUST', 'OPTIONS', 'VALUES'] as const) {
      const key = unificationReasonKey(reason);
      expect(key).toBe(`organizationFields.unify.reasons.${reason}`);
      expect(es.organizationFields.unify.reasons[reason]).toMatch(/^No se puede unificar/);
    }
  });

  it('says why a unification failed in words, for every reason the API gives, with a key es.json and en.json have', () => {
    for (const reason of ['KEY', 'TYPE', 'FILL', 'SOURCE', 'TRUST', 'OPTIONS', 'ORGANIZATION_FIELD_UNAVAILABLE'] as const) {
      expect(unificationFailureKey(reason)).toBe(`organizationFields.unify.failureReasons.${reason}`);
      expect(es.organizationFields.unify.failureReasons[reason]).toMatch(/\.$/);
      expect(en.organizationFields.unify.failureReasons[reason]).toMatch(/\.$/);
    }
    expect(es.organizationFields.unify.failed).toBe('No se pudo unificar.');
  });

  it('has no progress for a failed unification: progress is only for one that runs, or the count once done', () => {
    expect(unificationProgressOf(aUnification({ status: 'FAILED', failureReason: 'OPTIONS', failedAt: '2026-11-24T10:01:00.000Z' }))).toBeNull();
    expect(anyUnificationRunning({ candidates: [], unifications: [aUnification({ status: 'FAILED', failureReason: 'OPTIONS', failedAt: '2026-11-24T10:01:00.000Z' })] })).toBe(false);
  });

  it('tells progress while it runs and the count once done', () => {
    expect(unificationProgressOf(aUnification())).toEqual({ key: 'organizationFields.unify.running', params: { done: 4, total: 10 } });
    // tickets written meanwhile can make the count pass the start: never "11 of 10"
    expect(unificationProgressOf(aUnification({ rewritten: { tickets: 11, topicRules: 0, conditions: 0, automationRules: 0 } }))?.params).toEqual({ done: 11, total: 11 });
    expect(unificationProgressOf(aUnification({ status: 'COMPLETED', rewritten: { tickets: 11, topicRules: 1, conditions: 0, automationRules: 0 } }))).toEqual({ key: 'organizationFields.unify.completed', params: { done: 11 } });
    expect(anyUnificationRunning({ candidates: [], unifications: [aUnification({ status: 'COMPLETED' }), aUnification()] })).toBe(true);
    expect(anyUnificationRunning({ candidates: [], unifications: [aUnification({ status: 'COMPLETED' })] })).toBe(false);
  });

  it('marks a field being unified, and leaves a merged one out of the archived fields of «Formulario»', () => {
    const base = { scope: 'PRODUCT', label: 'Plan', help: null, type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null } as const;
    const catalog = {
      productId: 'p1',
      maxActiveFields: 20,
      topicRules: [],
      fields: [
        { ...base, id: 'f1', key: 'plan', archived: false, unifyingInto: 'o1' },
        { ...base, id: 'f2', key: 'old', archived: true },
        { ...base, id: 'f3', key: 'plan2', archived: true, mergedInto: 'o2' },
      ],
    } as unknown as CustomFieldCatalog;
    expect(isUnifyingField(catalog.fields[0]!)).toBe(true);
    expect(isUnifyingField(catalog.fields[1]!)).toBe(false);
    expect(archivedFields(catalog).map((f) => f.id)).toEqual(['f2']);
  });

  it('reads a null `unifyingInto` or `mergedInto` as absent, like a missing one', () => {
    const base = { scope: 'PRODUCT', label: 'Plan', help: null, type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null } as const;
    const catalog = {
      productId: 'p1',
      maxActiveFields: 20,
      topicRules: [],
      fields: [
        { ...base, id: 'f1', key: 'plan', archived: false, unifyingInto: null },
        { ...base, id: 'f2', key: 'old', archived: true, mergedInto: null },
      ],
    } as unknown as CustomFieldCatalog;
    expect(isUnifyingField(catalog.fields[0]!)).toBe(false);
    expect(archivedFields(catalog).map((f) => f.id)).toEqual(['f2']);
  });
});
