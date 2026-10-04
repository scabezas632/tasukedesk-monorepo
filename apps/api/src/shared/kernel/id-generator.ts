/**
 * Id port. The production implementation generates UUIDv7 (RFC 9562) as canonical lowercase
 * text; tests use a counting fake.
 */
export interface IdGenerator {
  next(): string;
}
