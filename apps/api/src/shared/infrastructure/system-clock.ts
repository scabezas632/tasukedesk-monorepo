import type { Clock } from '../kernel/clock.js';

/** The only place that reads the wall clock (the Clock port, tasuke-architecture). */
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
