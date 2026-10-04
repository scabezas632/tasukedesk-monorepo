import { v7 } from 'uuid';
import type { IdGenerator } from '../kernel/id-generator.js';

/** UUIDv7 (RFC 9562) ids; the `uuid` package keeps them monotonic within a millisecond. */
export class UuidV7IdGenerator implements IdGenerator {
  next(): string {
    return v7();
  }
}
