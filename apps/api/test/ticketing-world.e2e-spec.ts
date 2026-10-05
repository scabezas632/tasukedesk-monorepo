import { describe, expect, it } from 'vitest';
import { START, ticketingWorld } from './support/ticketing-world.js';

/** The world is rebuilt for every test, and so is its clock: a test must not inherit the instant another one left behind. */
describe('the ticketing world', () => {
  const w = ticketingWorld();

  it('lets a test move the clock', () => {
    w.clock.advance({ minutes: 5 });
    expect(w.clock.now().getTime()).toBe(START.getTime() + 300_000);
  });

  it('starts the next test at START again, whatever the one before did to the clock', () => {
    expect(w.clock.now().getTime()).toBe(START.getTime());
  });
});
