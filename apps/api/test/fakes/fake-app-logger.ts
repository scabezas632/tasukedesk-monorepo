import type { AppLogger, LogFields } from '../../src/shared/application/app-logger.js';

interface Line {
  readonly event: string;
  readonly fields: LogFields;
}

/** Remembers what the application logged, so a test can say what was (and was not) written. */
export class FakeAppLogger implements AppLogger {
  readonly warnings: Line[] = [];
  readonly infos: Line[] = [];
  readonly errors: Line[] = [];
  private readonly ordered: Line[] = [];

  info(event: string, fields: LogFields = {}): void {
    this.infos.push({ event, fields });
    this.ordered.push({ event, fields });
  }

  warn(event: string, fields: LogFields = {}): void {
    this.warnings.push({ event, fields });
    this.ordered.push({ event, fields });
  }

  error(event: string, fields: LogFields = {}): void {
    this.errors.push({ event, fields });
  }

  /** The info and warning lines, in the order they were written. */
  lines(): readonly Line[] {
    return [...this.ordered];
  }
}
