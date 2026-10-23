import type { CannedResponseAgentDirectory } from '../../src/canned-responses/application/ports/canned-response-agent.directory.js';
import type { CannedResponseAttachmentCopier, CannedResponseFileCopy, CannedResponseFileToCopy } from '../../src/canned-responses/application/ports/canned-response-attachment.copier.js';
import type { CannedResponseProductDirectory } from '../../src/canned-responses/application/ports/canned-response-product.directory.js';
import type { CannedResponseTarget, CannedResponseTargetDirectory, CannedResponseTargetTicket } from '../../src/canned-responses/application/ports/canned-response-target.directory.js';
import type { CannedResponseTeam, CannedResponseTeamDirectory } from '../../src/canned-responses/application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from '../../src/canned-responses/application/ports/canned-response-topic.directory.js';
import type { CannedResponseHistory, CannedResponseHistoryEntry } from '../../src/canned-responses/application/ports/canned-response.history.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** The teams products would answer: set them with `add`. */
export class FakeCannedResponseTeamDirectory implements CannedResponseTeamDirectory {
  private readonly teams = new Map<string, CannedResponseTeam>();

  /** Without a name, the team is called by its id. */
  add(team: Omit<CannedResponseTeam, 'name'> & { readonly name?: string }): this {
    this.teams.set(team.id, { ...team, name: team.name ?? `Team ${team.id}` });
    return this;
  }

  find(teamId: string): Promise<Option<CannedResponseTeam>> {
    const team = this.teams.get(canonicalUuid(teamId) ?? '');
    return Promise.resolve(team === undefined ? None : Some(team));
  }
}

/** The active topics of each product products would answer: set them with `add`. */
export class FakeCannedResponseTopicDirectory implements CannedResponseTopicDirectory {
  private readonly active = new Map<string, Set<string>>();
  private readonly parents = new Map<string, string | null>();

  /** A topic under a parent (`null`: a root); `lineageOf` walks these. */
  under(topicId: string, parentTopicId: string | null): this {
    this.parents.set(topicId, parentTopicId);
    return this;
  }

  lineageOf(_productId: string, topicId: string): Promise<readonly string[]> {
    const lineage: string[] = [];
    for (let current: string | null | undefined = topicId; current !== null && current !== undefined && this.parents.has(current); current = this.parents.get(current)) lineage.push(current);
    return Promise.resolve(lineage);
  }

  add(productId: string, ...topicIds: string[]): this {
    const topics = this.active.get(productId) ?? new Set<string>();
    for (const topicId of topicIds) topics.add(topicId);
    this.active.set(productId, topics);
    return this;
  }

  areActiveTopicsOf(productId: string, topicIds: readonly string[]): Promise<boolean> {
    const topics = this.active.get(productId) ?? new Set<string>();
    return Promise.resolve(topicIds.every((topicId) => topics.has(topicId)));
  }
}

/** The names of the products products would answer: set them with `add`. */
export class FakeCannedResponseProductDirectory implements CannedResponseProductDirectory {
  private readonly names = new Map<string, string>();

  add(productId: string, name: string): this {
    this.names.set(productId, name);
    return this;
  }

  nameOf(productId: string): Promise<Option<string>> {
    const name = this.names.get(productId);
    return Promise.resolve(name === undefined ? None : Some(name));
  }
}

/** The display names identity would answer: set them with `add`. */
export class FakeCannedResponseAgentDirectory implements CannedResponseAgentDirectory {
  private readonly names = new Map<string, string>();

  add(agentId: string, name: string): this {
    this.names.set(agentId, name);
    return this;
  }

  displayNameOf(agentId: string): Promise<Option<string>> {
    const name = this.names.get(agentId);
    return Promise.resolve(name === undefined ? None : Some(name));
  }
}

/** The tickets and escalations ticketing would answer, each with who reads it: set them with `ticket` and `escalation`. */
export class FakeCannedResponseTargetDirectory implements CannedResponseTargetDirectory {
  private readonly targets = new Map<string, { readonly ticket: CannedResponseTargetTicket; readonly reads: (actor: ActorRef) => boolean }>();

  ticket(ticketId: string, ticket: CannedResponseTargetTicket, reads: (actor: ActorRef) => boolean = () => true): this {
    this.targets.set(`ticket:${ticketId}`, { ticket, reads });
    return this;
  }

  escalation(escalationId: string, ticket: CannedResponseTargetTicket, reads: (actor: ActorRef) => boolean = () => true): this {
    this.targets.set(`escalation:${escalationId}`, { ticket, reads });
    return this;
  }

  ticketOf(actor: ActorRef, target: CannedResponseTarget): Promise<Option<CannedResponseTargetTicket>> {
    const key = 'ticketId' in target ? `ticket:${canonicalUuid(target.ticketId) ?? ''}` : `escalation:${canonicalUuid(target.escalationId) ?? ''}`;
    const found = this.targets.get(key);
    return Promise.resolve(found === undefined || !found.reads(actor) ? None : Some(found.ticket));
  }
}

/** The audit entries of each quick reply, newest first, as the audit context would answer them: set them with `add`. */
export class FakeCannedResponseHistory implements CannedResponseHistory {
  private readonly entries = new Map<string, CannedResponseHistoryEntry[]>();

  add(cannedResponseId: string, ...entries: CannedResponseHistoryEntry[]): this {
    this.entries.set(cannedResponseId, [...(this.entries.get(cannedResponseId) ?? []), ...entries]);
    return this;
  }

  entriesOf(cannedResponseId: string): Promise<readonly CannedResponseHistoryEntry[]> {
    return Promise.resolve(this.entries.get(cannedResponseId) ?? []);
  }
}

/** Copies every file into a new pending id (`copy-of-<file id>`), unless told the caller may not upload or a file is not available. Remembers each call. */
export class FakeCannedResponseAttachmentCopier implements CannedResponseAttachmentCopier {
  readonly calls: { readonly actor: ActorRef; readonly ticketId: string; readonly files: readonly CannedResponseFileToCopy[] }[] = [];
  uploadAllowed = true;
  readonly unavailable = new Set<string>();

  copyIntoTicket(actor: ActorRef, ticketId: string, files: readonly CannedResponseFileToCopy[]): Promise<readonly CannedResponseFileCopy[]> {
    this.calls.push({ actor, ticketId, files });
    return Promise.resolve(
      files.map((file): CannedResponseFileCopy => {
        if (!this.uploadAllowed) return { fileId: file.id, copied: false, reason: 'UPLOAD_NOT_ALLOWED' };
        if (this.unavailable.has(file.id)) return { fileId: file.id, copied: false, reason: 'NOT_AVAILABLE' };
        return { fileId: file.id, copied: true, attachmentId: `copy-of-${file.id}` };
      }),
    );
  }
}
