import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { KeepReason } from '../domain/erasure-plan.js';
import type { ExternalDestination } from '../domain/external-erasure.js';
import type { PersonalDataRequestRepository } from '../domain/personal-data-request.repository.js';
import type { PersonalDataErasureStartedError, PersonalDataNotAllowedError, PersonalDataRequestClosedError, PersonalDataRequestNotErasureError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import { erasureScopeOf } from './erasure-scope.js';
import type { ErasureScopeDeps } from './erasure-scope.js';
import { loadRequest } from './load-request.js';
import type { ExternalCopySources } from './ports/external-copies.js';
import type { KnownContact } from './ports/person-directory.js';
import type { Mention, PersonTicket, TicketReference } from './ports/person-tickets.js';
import type { PrivacyPolicy } from './privacy.policy.js';

export interface ErasurePreviewDeps extends ErasureScopeDeps {
  readonly requests: Pick<PersonalDataRequestRepository, 'findById'>;
  readonly policy: PrivacyPolicy;
  readonly external: ExternalCopySources;
}

export interface ErasurePreview {
  /** Who is marked as the person. */
  readonly contacts: readonly KnownContact[];
  readonly copyAddresses: readonly string[];
  /** The tickets of the person and their copies, the newest first. `kept`: why one is left out; `null` when it is erased. */
  readonly tickets: ReadonlyArray<PersonTicket & { readonly kept: KeepReason | null }>;
  /** The tickets of somebody else they took part in: those lose the address and what the person wrote. */
  readonly inCopy: readonly TicketReference[];
  /** What others wrote in those that names the person. `erased`: the officer chose to erase it too. The chosen ones first. */
  readonly mentions: ReadonlyArray<Mention & { readonly erased: boolean }>;
  /** There are more mentions than these. */
  readonly moreMentions: boolean;
  /** Of the tickets that are erased. */
  readonly counts: { readonly tickets: number; readonly messages: number; readonly files: number };
  readonly external: ReadonlyArray<{ readonly destination: ExternalDestination; readonly copies: number }>;
  /** One of the tickets is still open, kept or not: it has to be solved or closed first. */
  readonly blocked: boolean;
}

/** How many mentions the officer is shown. */
export const MAX_MENTIONS = 200;

/** ADR-0191 §4: what an erasure would take, until it starts. It changes nothing. */
export class PreviewErasure {
  constructor(private readonly deps: ErasurePreviewDeps) {}

  async execute(query: {
    readonly actor: ActorRef;
    readonly requestId: string;
  }): Promise<Result<ErasurePreview, PersonalDataNotAllowedError | PersonalDataRequestNotFoundError | PersonalDataRequestClosedError | PersonalDataRequestNotErasureError | PersonalDataErasureStartedError>> {
    const { external, personTickets } = this.deps;
    const loaded = await loadRequest(this.deps, query);
    if (loaded.isErr()) return loaded;
    const plan = loaded.unwrap().planToRead();
    if (plan.isErr()) return plan;
    const { addresses, kept } = plan.unwrap();
    const scope = await erasureScopeOf(this.deps, plan.unwrap(), loaded.unwrap().toSnapshot().person?.name ?? null);
    const reached = [...scope.erased, ...scope.inCopy].map(({ id }) => id);
    const [content, copies] = await Promise.all([
      personTickets.contentOf(scope.erased.map(({ id }) => id)),
      Promise.all(external.all().map(async (source) => ({ destination: source.destination, copies: (await source.copiesOf(reached)).length }))),
    ]);
    const mentions = [...scope.mentions.filter(({ erased }) => erased), ...scope.mentions.filter(({ erased }) => !erased)];
    const reasons = new Map(kept.map(({ ticketId, reason }) => [ticketId, reason]));
    return Ok({
      contacts: scope.contacts,
      copyAddresses: addresses,
      tickets: scope.tickets.map((ticket) => ({ ...ticket, kept: reasons.get(ticket.id) ?? null })),
      inCopy: scope.inCopy,
      mentions: mentions.slice(0, MAX_MENTIONS),
      moreMentions: mentions.length > MAX_MENTIONS,
      counts: { tickets: scope.erased.length, ...content },
      external: copies,
      blocked: scope.tickets.some(({ open }) => open),
    });
  }
}
