import type { z } from 'zod';

export class UnregisteredEventTypeError extends Error {
  constructor(readonly eventType: string) {
    super(`No payload contract is registered for event type ${eventType}`);
    this.name = 'UnregisteredEventTypeError';
  }
}

/** Names the invalid fields only: the values of a payload are never echoed (golden rule 7). */
export class InvalidEventPayloadError extends Error {
  constructor(
    readonly eventType: string,
    readonly paths: readonly string[],
  ) {
    super(`Payload of event ${eventType} breaks its contract at: ${paths.join(', ') || '(root)'}`);
    this.name = 'InvalidEventPayloadError';
  }
}

/**
 * Payload contract per event type. A context registers the schemas of its events (they live in
 * `@tasuke/contracts`); the outbox mapper validates with them before insert, so a malformed or
 * unregistered event can never be persisted, let alone published. A type may also register a
 * contract for one `schemaVersion` (ADR-0089 §1: the facts a version made required); events of
 * any other version keep the contract of the type.
 */
export class EventSchemaRegistry {
  private readonly schemas = new Map<string, z.ZodType>();
  private readonly versioned = new Map<string, z.ZodType>();

  register(type: string, schema: z.ZodType, schemaVersion?: number): void {
    if (schemaVersion === undefined) this.schemas.set(type, schema);
    else this.versioned.set(versionKey(type, schemaVersion), schema);
  }

  /** Returns the payload as the contract sees it (a non-strict object schema strips unknown keys). */
  parse(type: string, payload: unknown, schemaVersion?: number): Record<string, unknown> {
    const schema = this.schemas.get(type);
    if (schema === undefined) throw new UnregisteredEventTypeError(type);
    const contract = (schemaVersion === undefined ? undefined : this.versioned.get(versionKey(type, schemaVersion))) ?? schema;
    const parsed = contract.safeParse(payload);
    if (!parsed.success) {
      throw new InvalidEventPayloadError(type, [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))]);
    }
    return parsed.data as Record<string, unknown>; // boundary cast: a payload contract is an object schema
  }
}

const versionKey = (type: string, schemaVersion: number): string => `${type}@${String(schemaVersion)}`;
