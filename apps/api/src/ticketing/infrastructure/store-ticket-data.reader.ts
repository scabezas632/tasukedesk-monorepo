import type { TagCatalogRepository } from '../../products/domain/tag-catalog.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { CUSTOMER_EMAIL_MARK } from '../application/customer-address-redaction.js';
import { integrationCustomFieldsOf, isIntegrationField, plainFileNameOf } from '../application/integration-custom-fields.js';
import type { CompanyTagDirectory } from '../application/ports/company-tag.directory.js';
import type { CustomFieldFormDirectory } from '../application/ports/custom-field-form.directory.js';
import type { TicketData, TicketDataCatalog, TicketDataCatalogField, TicketDataFile, TicketDataReader, TicketDataTag } from '../application/ports/ticket-data.reader.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { TicketTextSources } from './store-ticket-texts.js';
import { StoreTicketTexts } from './store-ticket-texts.js';

export interface TicketDataSources extends TicketTextSources {
  readonly tickets: Pick<TicketRepository, 'findById'>;
  readonly tagCatalogs: Pick<TagCatalogRepository, 'findByProduct'>;
  readonly companyTags: CompanyTagDirectory;
  /** ADR-0118 §12: the product's custom field catalog as ticketing reads it (labels and `sharedWithIntegrations` included). */
  readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf'>;
  /** ADR-0143 §10: the files of a `FILE` field, read only for their names, type and size and only when the caller asks for them. */
  readonly attachments: Pick<AttachmentRepository, 'findByIds'>;
}

/**
 * `TicketDataReader` over the stores of the ticketing, products and contacts contexts, in the organization of the request (ADR-0104 §2, §4). The values go through
 * the same rule as Slack's (`integrationCustomFieldsOf`, a CHECKBOX in English: the tools answer an assistant), and every text that belongs to the ticket (a tag
 * name, a field label, a value) through the shared reader (`StoreTicketTexts`): the contact's exact e-mails replaced by the constant mark of the tools. Nothing it
 * reads is logged (golden rule 7).
 */
export class StoreTicketData implements TicketDataReader {
  private readonly texts: StoreTicketTexts;

  constructor(private readonly sources: TicketDataSources) {
    this.texts = new StoreTicketTexts(sources);
  }

  async dataOf(ticketId: string, options: { readonly fileNames?: boolean } = {}): Promise<Option<TicketData>> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone()) return None;
    const ticket = found.unwrap().toSnapshot();
    const { productId } = ticket;
    if (productId === null) return None;
    const companyId = ticket.contact.companyId;
    const [tags, companyTagIds, fields, { redact }] = await Promise.all([
      this.tagsOf(productId),
      companyId === null ? Promise.resolve([]) : this.sources.companyTags.tagsOf(productId, companyId),
      ticket.customFields.length === 0 ? Promise.resolve([]) : this.sources.customFields.catalogOf(productId),
      this.texts.redactionOfTickets([ticket], CUSTOMER_EMAIL_MARK),
    ]);
    const names = new Map(tags.map((tag) => [tag.id, tag.name]));
    const namesOf = (ids: readonly string[]): string[] => ids.flatMap((id) => (names.has(id) ? [redact(names.get(id) as string)] : []));
    const shared = integrationCustomFieldsOf(fields, ticket.customFields, 'en');
    const files = options.fileNames === true ? await this.filesOf(ticket.id, ticket.customFields, shared) : new Map<string, readonly TicketDataFile[]>();
    return Some({
      productId,
      tags: namesOf(ticket.tagIds),
      companyTags: namesOf(companyTagIds),
      fields: shared.map((field) => ({
        key: field.key,
        label: redact(field.label),
        type: field.type,
        text: redact(field.text),
        ...(files.has(field.fieldId) ? { files: (files.get(field.fieldId) as readonly TicketDataFile[]).map((file) => ({ ...file, name: redact(file.name) })) } : {}),
      })),
    });
  }

  /**
   * ADR-0143 §10: the files of each shared FILE field, in the order of its value, from the attachment rows in one query: a row of this ticket that is in THAT field
   * now (the rule of the ticket view and of the download), never an expired one (no name left). The name is plain text; its e-mail replacement is the caller's.
   */
  private async filesOf(ticketId: string, values: readonly TicketCustomFieldValue[], shared: readonly { readonly fieldId: string }[]): Promise<Map<string, readonly TicketDataFile[]>> {
    const wanted = new Set(shared.map((field) => field.fieldId));
    const listed = values.filter((value) => value.type === 'FILE' && wanted.has(value.fieldId) && Array.isArray(value.value));
    const ids = listed.flatMap((value) => value.value as readonly string[]);
    const named = new Map<string, readonly TicketDataFile[]>();
    if (ids.length === 0) return named;
    const rows = new Map((await this.sources.attachments.findByIds(ids)).map((row) => [row.toSnapshot().id, row]));
    for (const value of listed) {
      const files = (value.value as readonly string[]).flatMap((id): TicketDataFile[] => {
        const row = rows.get(id);
        const snapshot = row?.toSnapshot();
        if (row === undefined || snapshot === undefined || snapshot.ticketId !== ticketId || row.customFieldId !== value.fieldId || snapshot.filename === null) return [];
        const name = plainFileNameOf(snapshot.filename);
        return name === '' ? [] : [{ name, contentType: row.contentType, size: snapshot.size }];
      });
      if (files.length > 0) named.set(value.fieldId, files);
    }
    return named;
  }

  async catalogOf(productId: string): Promise<TicketDataCatalog> {
    const [tags, fields] = await Promise.all([this.tagsOf(productId), this.sources.customFields.catalogOf(productId)]);
    return {
      tags,
      fields: fields.filter(isIntegrationField).map(
        (field): TicketDataCatalogField => ({
          fieldId: field.fieldId,
          key: field.key,
          label: field.label ?? field.key,
          type: field.type,
          archived: field.archived,
          ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ value: option.value, label: option.label })) }),
        }),
      ),
    };
  }

  private async tagsOf(productId: string): Promise<TicketDataTag[]> {
    const found = await this.sources.tagCatalogs.findByProduct(productId);
    return found.isSome() ? found.unwrap().tags().map((tag) => ({ id: tag.id, name: tag.name, archived: tag.archived })) : [];
  }
}
