import { existsSync, readFileSync } from 'node:fs';
import {
  AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX,
  AUTOMATION_NOTICE_CREATION_EVENT,
  AUTOMATION_NOTICE_CREATION_PLACEHOLDERS,
  AUTOMATION_NOTICE_PLACEHOLDERS,
  AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS,
  AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS,
} from '@tasuke/contracts/automation-notice-placeholders';
import { describe, expect, it } from 'vitest';

/**
 * The SDK has no runtime workspace dependency, so it keeps its own copy of the placeholders an automation notice may hold, which the panel lists for the
 * admin. The API validates templates with the list of `@tasuke/contracts`: if the two drift, the panel offers a placeholder the API refuses, or hides one it
 * accepts, and no test of either side alone notices. (The same gate for the headers is in `sdk-headers.spec.ts`.)
 */
describe('the notice placeholders the SDK lists are the ones the API accepts', () => {
  const path = new URL('../../../packages/sdk/src/automation-notice-placeholders.ts', import.meta.url);
  const sdk = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const listOf = (name: string): string[] | undefined => {
    const body = new RegExp(`export const ${name} = Object\\.freeze\\(\\[([^\\]]*)\\]`).exec(sdk)?.[1];
    return body === undefined ? undefined : [...body.matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '');
  };

  it('lists the placeholders of every trigger, in the same order', () => {
    expect(listOf('AUTOMATION_NOTICE_PLACEHOLDERS')).toEqual([...AUTOMATION_NOTICE_PLACEHOLDERS]);
  });

  it('lists the creation-only placeholders', () => {
    expect(listOf('AUTOMATION_NOTICE_CREATION_PLACEHOLDERS')).toEqual([...AUTOMATION_NOTICE_CREATION_PLACEHOLDERS]);
  });

  it('lists the placeholders of a ticket opened by a move or a split into another product, and their events (ADR-0095)', () => {
    expect(listOf('AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS')).toEqual([...AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS]);
    expect(listOf('AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS')).toEqual([...AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS]);
  });

  it('names a custom field by the same prefix (ADR-0118 §13)', () => {
    expect(/export const AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX = '([^']+)'/.exec(sdk)?.[1]).toBe(AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX);
  });

  it('adds them on the same event', () => {
    expect(/export const AUTOMATION_NOTICE_CREATION_EVENT = '([^']+)'/.exec(sdk)?.[1]).toBe(AUTOMATION_NOTICE_CREATION_EVENT);
  });
});
