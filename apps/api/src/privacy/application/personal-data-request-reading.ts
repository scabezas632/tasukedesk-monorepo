import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { PersonalDataRequest } from '../domain/personal-data-request.js';
import type { DataFile } from '../domain/data-file.js';
import type { ErasureRun } from '../domain/erasure-run.js';
import type { Correction } from '../domain/correction.js';
import type { Freeze } from '../domain/freeze.js';
import type { ExternalErasure } from '../domain/external-erasure.js';
import type { ExtensionReason, PersonalDataRequestSnapshot, RequestOutcome } from '../domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../domain/personal-data-request.repository.js';
import type { PersonalDataNotAllowedError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import { loadRequest } from './load-request.js';
import type { PersonalDataRequestReader } from './ports/personal-data-request.reader.js';
import type { PrivacyAgentNames } from './ports/privacy-agent-names.js';
import type { PrivacyPolicy } from './privacy.policy.js';

export interface PersonalDataRequestReadingDeps {
  readonly reader: PersonalDataRequestReader & Pick<PersonalDataRequestRepository, 'findById'>;
  readonly agents: PrivacyAgentNames;
  readonly policy: PrivacyPolicy;
}

/** `displayName` is `null` when the organization does not have that agent any more. */
export interface AttendedBy {
  readonly agentId: string;
  readonly displayName: string | null;
}

export interface PersonalDataRequestView extends Pick<PersonalDataRequestSnapshot, 'id' | 'kind' | 'person' | 'askedOn' | 'dueOn' | 'identityCheck' | 'ticket' | 'openedAt'> {
  readonly number: string;
  readonly extension: { readonly reason: ExtensionReason; readonly at: Date; readonly by: AttendedBy } | null;
  /** The erasure once it is confirmed: how far it got, and where it is copied outside until the request closes. */
  readonly run: (Omit<ErasureRun, 'confirmedBy' | 'reach' | 'issues' | 'external'> & { readonly confirmedBy: AttendedBy; readonly external: ReadonlyArray<Omit<ExternalErasure, 'doneBy'> & { readonly doneBy: AttendedBy | null }> }) | null;
  /** The file with the data of the person, in a request to see them or to take them away. What stays once it is closed is the proof of it. */
  readonly file: (Omit<DataFile, 'id' | 'askedBy' | 'attempts' | 'attempt'> & { readonly askedBy: AttendedBy }) | null;
  /** Once the data of the person are frozen (§5). It stays when the request closes, and when they are unfrozen: it is the proof of what was done. */
  readonly frozen: (Omit<NonNullable<Freeze['done']>, 'by'> & { readonly by: AttendedBy }) | null;
  /** Each time the data of the person were corrected (§5): what, never the values. */
  readonly corrected: ReadonlyArray<Omit<Correction['done'][number], 'by'> & { readonly by: AttendedBy }>;
  readonly outcome: (Omit<RequestOutcome, 'by'> & { readonly by: AttendedBy }) | null;
  readonly openedBy: AttendedBy;
}

const runOf = ({ confirmedAt, confirmedBy, startsAt, startedAt, finishedAt, counts, steps, external }: ErasureRun, who: (agentId: string) => AttendedBy): PersonalDataRequestView['run'] => ({
  confirmedAt,
  confirmedBy: who(confirmedBy),
  startsAt,
  startedAt,
  finishedAt,
  counts,
  steps,
  external: external.map((one) => ({ ...one, doneBy: one.doneBy === null ? null : who(one.doneBy) })),
});

const fileOf = ({ language, state, askedAt, askedBy, endedAt, expiresAt, size, counts, downloads }: DataFile, who: (agentId: string) => AttendedBy): PersonalDataRequestView['file'] => ({
  language,
  state,
  askedAt,
  askedBy: who(askedBy),
  endedAt,
  expiresAt,
  size,
  counts,
  downloads,
});

async function viewsOf(agents: PrivacyAgentNames, rows: readonly PersonalDataRequestSnapshot[]): Promise<readonly PersonalDataRequestView[]> {
  const ids = rows.flatMap((row) => [row.openedBy, row.extension?.by, row.run?.confirmedBy, row.disclosure?.file?.askedBy, row.freeze?.done?.by, ...(row.correction?.done ?? []).map(({ by }) => by), ...(row.run?.external ?? []).map(({ doneBy }) => doneBy), row.outcome?.by]).filter((id) => id != null);
  const names = ids.length === 0 ? new Map<string, string>() : await agents.displayNamesOf([...new Set(ids)]);
  const who = (agentId: string): AttendedBy => ({ agentId, displayName: names.get(agentId) ?? null });
  return rows.map((row) => ({
    id: row.id,
    number: PersonalDataRequest.fromSnapshot(row).number,
    kind: row.kind,
    person: row.person,
    askedOn: row.askedOn,
    dueOn: row.dueOn,
    identityCheck: row.identityCheck,
    ticket: row.ticket,
    extension: row.extension === null ? null : { ...row.extension, by: who(row.extension.by) },
    run: row.run === null ? null : runOf(row.run, who),
    file: row.disclosure?.file == null ? null : fileOf(row.disclosure.file, who),
    frozen: row.freeze?.done == null ? null : { ...row.freeze.done, by: who(row.freeze.done.by) },
    corrected: (row.correction?.done ?? []).map((one) => ({ ...one, by: who(one.by) })),
    outcome: row.outcome === null ? null : { ...row.outcome, by: who(row.outcome.by) },
    openedBy: who(row.openedBy),
    openedAt: row.openedAt,
  }));
}

export interface ListPersonalDataRequestsQuery extends PageQuery {
  readonly actor: ActorRef;
  readonly state: 'OPEN' | 'CLOSED';
}

/** The open ones by their deadline, or the closed ones from the last. */
export class ListPersonalDataRequests {
  constructor(private readonly deps: PersonalDataRequestReadingDeps) {}

  async execute(
    query: ListPersonalDataRequestsQuery,
  ): Promise<Result<{ readonly items: readonly PersonalDataRequestView[]; readonly nextCursor: string | null }, PersonalDataNotAllowedError | InvalidListQueryError>> {
    const { agents, policy, reader } = this.deps;
    const allowed = policy.mayAttend(query.actor);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const page = { limit: bounds.limit + 1, after: bounds.after };
    const { items, nextCursor } = pageOf(query.state === 'OPEN' ? await reader.open(page) : await reader.closed(page), bounds.limit);
    return Ok({ items: await viewsOf(agents, items), nextCursor });
  }
}

export class GetPersonalDataRequest {
  constructor(private readonly deps: PersonalDataRequestReadingDeps) {}

  async execute({ actor, requestId }: { readonly actor: ActorRef; readonly requestId: string }): Promise<Result<PersonalDataRequestView, PersonalDataNotAllowedError | PersonalDataRequestNotFoundError>> {
    const loaded = await loadRequest({ policy: this.deps.policy, requests: this.deps.reader }, { actor, requestId });
    if (loaded.isErr()) return loaded;
    const [view] = await viewsOf(this.deps.agents, [loaded.unwrap().toSnapshot()]);
    return Ok(view!);
  }
}
