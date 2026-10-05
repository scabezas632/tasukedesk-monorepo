import type { AppLogger, LogFields } from '../../src/shared/application/app-logger.js';

/** Remembers what the application logged, so a test can say what was (and was not) written. */
export class FakeAppLogger implements AppLogger {
  readonly warnings: Array<{ readonly event: string; readonly fields: LogFields }> = [];

  warn(event: string, fields: LogFields = {}): void {
    this.warnings.push({ event, fields });
  }
}
