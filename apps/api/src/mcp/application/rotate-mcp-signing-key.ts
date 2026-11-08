import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { McpSigningKeys } from './mcp-signing-keys.js';

/** The event of a rotation the organization's administration asked for (ADR-0103 §3, user decision 2026-11-07): the ring, the new key and when it signs. */
export const MCP_SIGNING_KEY_ROTATED = 'mcp.signing-key-rotated';

export interface RotateMcpSigningKeyCommand {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}

export type RotateMcpSigningKeyError = InsufficientRoleError | SecretSealingNotConfiguredError | ConcurrencyError;

/** What a rotation answers: the key that signs next and from when (after the grace, so the replicas and clients see it first). */
export interface McpSigningKeyRotated {
  readonly kid: string;
  readonly signsFrom: Date;
}

/**
 * ADR-0103 §3 (Firma), decided 2026-11-07: rotating the organization's MCP key ring is manual and a TENANT_ADMIN's. A new key signs once the grace ends; the
 * previous one keeps signing meanwhile and verifying after, so no token in flight breaks. A rotation asked during the grace of the previous one generates
 * nothing and answers the waiting key. The rotation and its audit event are one unit of work.
 */
export class RotateMcpSigningKey {
  constructor(
    private readonly keys: Pick<McpSigningKeys, 'rotate'>,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RotateMcpSigningKeyCommand): Promise<Result<McpSigningKeyRotated, RotateMcpSigningKeyError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<McpSigningKeyRotated, RotateMcpSigningKeyError>> => {
      const rotated = await this.keys.rotate();
      if (rotated.isErr()) return rotated;
      const { ringId, key, generated } = rotated.unwrap();
      if (generated) {
        await this.events.record([eventOf(MCP_SIGNING_KEY_ROTATED, { type: 'McpSigningKeyRing', id: ringId, productId: null }, { kid: key.kid, signsFrom: key.signsFrom.toISOString() }, ctx)]);
      }
      return Ok({ kid: key.kid, signsFrom: key.signsFrom });
    });
  }
}
