import type { InternalText, InternalTextSource } from '../../../privacy/application/ports/person-data.js';
import type { TagCatalogRepository } from '../../../products/domain/tag-catalog.repository.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CustomFieldFormDirectory } from '../../application/ports/custom-field-form.directory.js';
import type { AttachmentRepository } from '../../domain/attachment.repository.js';
import type { Message } from '../../domain/message.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import { customerSubjectOf } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { MessageVisibility } from '../../domain/ticket-vocabulary.js';
import { fieldsOfTicket, fieldTextOf, fileIdsOf } from './mongo-person-conversations.js';
import type { TicketDependencyDoc } from './ticket-dependency.schema.js';

export interface TicketingInternalTextSources {
  readonly dependencies: TenantScopedCollection<TicketDependencyDoc>;
  readonly ticketRepository: Pick<TicketRepository, 'findById'>;
  readonly messageRepository: Pick<MessageRepository, 'findByTicket'>;
  readonly attachments: Pick<AttachmentRepository, 'findByIds'>;
  readonly forms: Pick<CustomFieldFormDirectory, 'formOf'>;
  readonly tagCatalogs: Pick<TagCatalogRepository, 'findByProduct'>;
}

const textOf = (kind: InternalText['kind'], text: string, writtenAt: Date | null = null, label: string | null = null): InternalText => ({ kind, label, writtenAt, text });
const written = (kind: 'NOTE' | 'REQUEST', messages: readonly Message[]): InternalText[] => messages.map((message) => textOf(kind, message.plainText(), message.toSnapshot().createdAt));

/** Implements the privacy port `InternalTextSource` for ticketing (ADR-0191 §3): what the customer of a ticket never read of it, for the officer only (golden rule 2). */
export class TicketingInternalTexts implements InternalTextSource {
  readonly context = 'ticketing';

  constructor(private readonly sources: TicketingInternalTextSources) {}

  /** Counted by reading them, so that both always agree. An officer asks it a few times for each person. */
  async countOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const ticketId of ticketIds) {
      const { length } = await this.textsOf(ticketId);
      if (length > 0) counts.set(ticketId, length);
    }
    return counts;
  }

  async textsOf(ticketId: string): Promise<readonly InternalText[]> {
    const found = await this.sources.ticketRepository.findById(ticketId);
    const id = canonicalUuid(ticketId);
    if (found.isNone() || id === undefined) return [];
    const ticket = found.unwrap().toSnapshot();
    if (ticket.erasedAt !== undefined) return [];
    const ofTicket = [
      ...(ticket.subject === null || ticket.subject === customerSubjectOf(ticket) ? [] : [textOf('SUBJECT', ticket.subject)]),
      ...(await this.hiddenFieldsOf(ticket)),
      ...(await this.tagsOf(ticket)),
    ];
    const notes = written('NOTE', await this.sources.messageRepository.findByTicket(id, { visibility: MessageVisibility.INTERNAL }));
    const requests: InternalText[] = [];
    for (const { dependentTicketId } of await this.sources.dependencies.driver.find({ originTicketId: toBinary(id) }, { projection: { dependentTicketId: 1 } })) {
      requests.push(...written('REQUEST', await this.sources.messageRepository.findByTicket(fromBinary(dependentTicketId))));
    }
    const dated = [...notes, ...requests].sort((a, b) => (a.writtenAt?.getTime() ?? 0) - (b.writtenAt?.getTime() ?? 0));
    return [...ofTicket, ...dated].filter(({ text }) => text !== '');
  }

  private async hiddenFieldsOf(ticket: TicketSnapshot): Promise<InternalText[]> {
    const { hidden, labelOf } = await fieldsOfTicket(this.sources.forms, ticket);
    const texts: InternalText[] = [];
    for (const value of hidden) {
      const ids = fileIdsOf(value);
      // A field of files holds ids, which say nothing: its files are named.
      const text = value.type !== 'FILE' ? fieldTextOf(value) : (await this.sources.attachments.findByIds(ids)).flatMap((file) => file.toSnapshot().filename ?? []).join(', ');
      texts.push(textOf('FIELD', text, null, labelOf(value)));
    }
    return texts;
  }

  private async tagsOf({ productId, tagIds }: TicketSnapshot): Promise<InternalText[]> {
    if (productId === null || tagIds.length === 0) return [];
    const catalog = await this.sources.tagCatalogs.findByProduct(productId);
    if (catalog.isNone()) return [];
    const { tags } = catalog.unwrap().toSnapshot();
    const names = tagIds.flatMap((tagId) => tags.find((tag) => tag.id === tagId)?.name ?? []);
    return [textOf('TAGS', names.join(', '))];
  }
}
