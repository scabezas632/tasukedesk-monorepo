import { Logger } from '@nestjs/common';
import type { AppLogger, LogFields } from '../application/app-logger.js';

/**
 * Field names that never carry their value to a line, whatever it is (observability-logging: redaction is the backstop, not the policy). Secrets of any kind
 * (ADR-0046 §4: client secrets, private keys, assertions, PKCE verifiers), credentials and what binds a sign-in attempt, the address of a person (golden rule 7) and the text of a ticket search (`q`, `text`; ADR-0082 §7).
 */
const REDACTED = /secret|private|password|passphrase|token|assertion|verifier|nonce|^state$|email|authorization|cookie|credential|^q$|^text$/i;

const lineOf = (event: string, fields: LogFields): string =>
  [event, ...Object.entries(fields).map(([key, value]) => `${key}=${REDACTED.test(key) ? '[redacted]' : String(value)}`)].join(' ');

/** The `AppLogger` port over Nest's logger: `event key=value key=value`, the same shape as the lines the guards write. */
export class NestAppLogger implements AppLogger {
  private readonly logger: Logger;

  constructor(context: string) {
    this.logger = new Logger(context);
  }

  info(event: string, fields: LogFields = {}): void {
    this.logger.log(lineOf(event, fields));
  }

  warn(event: string, fields: LogFields = {}): void {
    this.logger.warn(lineOf(event, fields));
  }

  error(event: string, fields: LogFields = {}): void {
    this.logger.error(lineOf(event, fields));
  }
}
