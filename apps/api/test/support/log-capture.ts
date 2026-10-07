import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { expect, vi } from 'vitest';

const PROBE = 'log-capture probe';
const LEVELS = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;

/** One line for a call of the logger: EVERY argument, not only the first (a context, an object or an error can carry what a message does not). */
const lineOf = (args: readonly unknown[]): string => args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 6, breakLength: Infinity }))).join(' ');

export interface LogCapture {
  /** What the application logged since `start()`, one entry per call, every argument serialized. */
  readonly lines: string[];
  /** Spies on every level of the Nest logger (call `vi.restoreAllMocks()` after the test) and forgets what was captured before. */
  start(): void;
  /** Fails unless the spies are live: it logs a probe through the real logger, requires it to be captured, and takes it out again. For a flow that logs nothing on purpose. */
  expectLive(): void;
  /** Fails when nothing was captured: an assertion that a secret is "never logged" over an empty capture proves nothing. */
  expectCaptured(): void;
}

/** The log of a test that asserts what is never said: the spies must see the calls (all of their arguments), and the test must be able to prove they saw something. */
export function captureLogs(): LogCapture {
  const lines: string[] = [];
  return {
    lines,
    start() {
      lines.length = 0;
      for (const level of LEVELS) vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void lines.push(lineOf(args)));
    },
    expectLive() {
      const before = lines.length;
      new Logger('LogCaptureProbe').log(PROBE);
      expect(lines.slice(before), 'the log spies are not live: a probe through the logger was not captured').toEqual([PROBE]);
      lines.length = before;
    },
    expectCaptured() {
      expect(lines.length, 'the log spies captured nothing, so "never logged" would be proved over nothing').toBeGreaterThan(0);
    },
  };
}
