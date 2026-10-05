import { Logger } from '@nestjs/common';
import type { AppLogger, LogFields } from '../application/app-logger.js';

/** The `AppLogger` port over Nest's logger: `event key=value key=value`, the same shape as the lines the guards write. */
export class NestAppLogger implements AppLogger {
  private readonly logger: Logger;

  constructor(context: string) {
    this.logger = new Logger(context);
  }

  warn(event: string, fields: LogFields = {}): void {
    this.logger.warn([event, ...Object.entries(fields).map(([key, value]) => `${key}=${String(value)}`)].join(' '));
  }
}
