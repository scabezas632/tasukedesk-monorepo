import type { ActorRef } from './actor-ref.js';
import type { Clock } from './clock.js';
import type { IdGenerator } from './id-generator.js';

/** Everything an aggregate needs to stay deterministic and to stamp the events it records. */
export interface DomainContext {
  readonly actor: ActorRef;
  /** From the Clock, read once per use case execution. */
  readonly now: Date;
  /** Shared by the whole causal chain. */
  readonly correlationId: string;
  /** The command or event that caused this change. */
  readonly causationId: string;
  nextId(): string;
}

export interface DomainContextInput {
  readonly actor: ActorRef;
  readonly correlationId?: string | undefined;
  readonly causationId?: string | undefined;
}

/** Application port: use cases build their DomainContext through it. */
export interface DomainContextFactory {
  create(input: DomainContextInput): DomainContext;
}

/** The one implementation, built from the Clock and IdGenerator ports. */
export class DefaultDomainContextFactory implements DomainContextFactory {
  constructor(
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  create(input: DomainContextInput): DomainContext {
    const now = this.clock.now();
    return {
      actor: input.actor,
      now,
      correlationId: input.correlationId ?? this.ids.next(),
      causationId: input.causationId ?? this.ids.next(),
      nextId: () => this.ids.next(),
    };
  }
}
