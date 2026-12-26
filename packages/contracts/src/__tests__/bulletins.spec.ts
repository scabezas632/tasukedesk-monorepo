import { describe, expect, it } from 'vitest';
import {
  bulletinsEventSchemas,
  componentGroupOrderRequestSchema,
  createComponentGroupRequestSchema,
  createServiceComponentRequestSchema,
  updateComponentGroupRequestSchema,
  updateServiceComponentRequestSchema,
} from '../index.js';

const ID = '019a0000-0000-7000-8000-0000000000a1';

describe('requests of the components of Shirase (ADR-0173 §3)', () => {
  it('trims a name and bounds it to 100 characters', () => {
    expect(createComponentGroupRequestSchema.parse({ name: '  iBuilder  ' })).toEqual({ name: 'iBuilder' });
    expect(createComponentGroupRequestSchema.safeParse({ name: 'x'.repeat(101) }).success).toBe(false);
    expect(createComponentGroupRequestSchema.safeParse({ name: '  ' }).success).toBe(false);
  });

  it('bounds a description to 300 code points', () => {
    expect(createServiceComponentRequestSchema.safeParse({ name: 'a', description: '\u{1F600}'.repeat(300) }).success).toBe(true);
    expect(createServiceComponentRequestSchema.safeParse({ name: 'a', description: 'x'.repeat(301) }).success).toBe(false);
  });

  it('takes every widget or some, and nothing else', () => {
    for (const visibility of [{ kind: 'ALL' }, { kind: 'SOME', widgets: [] }, { kind: 'SOME', widgets: [{ kind: 'PRODUCT_GROUP', id: ID }] }]) {
      expect(createComponentGroupRequestSchema.safeParse({ name: 'a', visibility }).success).toBe(true);
    }
    expect(createComponentGroupRequestSchema.safeParse({ name: 'a', visibility: { kind: 'ALL', widgets: [] } }).success).toBe(false);
    expect(createComponentGroupRequestSchema.safeParse({ name: 'a', visibility: { kind: 'SOME', widgets: [{ kind: 'TEAM', id: ID }] } }).success).toBe(false);
  });

  it('asks a group change for its visibility and a component change for its group', () => {
    expect(updateComponentGroupRequestSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(updateServiceComponentRequestSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(updateServiceComponentRequestSchema.safeParse({ name: 'a', groupId: null }).success).toBe(true);
  });

  it('refuses a key nobody declared', () => {
    expect(componentGroupOrderRequestSchema.safeParse({ groupIds: [ID], extra: 1 }).success).toBe(false);
  });
});

describe('events of the components (ADR-0173 §9)', () => {
  it('carries ids and closed facts, never a name', () => {
    const visibility = bulletinsEventSchemas['bulletins.visibility-changed'];
    expect(visibility.safeParse({ componentGroupId: ID, visibility: 'SOME', widgetIds: [ID] }).success).toBe(true);
    expect(visibility.safeParse({ componentId: ID, visibility: 'ALL', widgetIds: [] }).success).toBe(true);
    expect(visibility.safeParse({ visibility: 'ALL', widgetIds: [] }).success).toBe(false);
    expect(visibility.safeParse({ componentId: ID, componentGroupId: ID, visibility: 'ALL', widgetIds: [] }).success).toBe(false);
    expect(bulletinsEventSchemas['bulletins.component-group-created'].safeParse({ componentGroupId: ID, name: 'x' }).success).toBe(false);
    expect(bulletinsEventSchemas['bulletins.component-created'].safeParse({ componentId: ID, componentGroupId: null }).success).toBe(true);
  });
});
