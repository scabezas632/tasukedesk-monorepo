import { SHOWN_EXPIRED_COPIES } from '@tasuke/contracts';
import { expect, it } from 'vitest';
import { SHOWN_COPIES } from '../src/privacy/application/external-copies-removing.js';

it('lets the officer settle at once every copy of an expired ticket that is on screen (ADR-0191 §7)', () => {
  expect(SHOWN_COPIES).toBe(SHOWN_EXPIRED_COPIES);
});
