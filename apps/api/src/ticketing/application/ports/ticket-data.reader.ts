import type { Option } from '../../../shared/kernel/result.js';
import type { CustomFieldDefinitionType } from '../../domain/ticket-custom-fields.js';

/** ADR-0143 §10: a file of a `FILE` field as an assistant may read it: its name (plain, the contact's e-mail replaced), its type and its size. Never an id, content or an address to download it. PERSONAL DATA in the name. */
export interface TicketDataFile {
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
}

/**
 * ADR-0104 §2: one custom field value an integration may receive, by its field's key and label, with the text a template shows of it. PERSONAL DATA in a `TEXT`.
 * A `FILE` field's text is how many files it holds (ADR-0143 §10); `files` only when the reader was asked for them.
 */
export interface TicketDataField {
  readonly key: string;
  readonly label: string;
  readonly type: CustomFieldDefinitionType;
  readonly text: string;
  readonly files?: readonly TicketDataFile[];
}

/**
 * ADR-0104 §2, ADR-0091 §6, ADR-0118 §12: the ticket data of a ticket, whole (whoever hands it out applies its own caps): the current names of its own tags and
 * of the tags its company has in the ticket's product, in the order they were set, and the values of its fields shared with integrations, in catalog order. Every
 * text has the exact e-mails of the ticket's contact replaced (§4). Never the system context nor a CONTEXT value the page reported (ADR-0118 §8).
 */
export interface TicketData {
  readonly productId: string;
  readonly tags: readonly string[];
  readonly companyTags: readonly string[];
  readonly fields: readonly TicketDataField[];
}

/** A tag of a product's catalog, archived ones included (a ticket keeps an archived tag, and the inbox filters by it). */
export interface TicketDataTag {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

/**
 * A field of a product's catalog that an integration may receive (ADR-0118 §12: `sharedWithIntegrations`; never a CONTEXT field the page reports), archived ones
 * included. `options`: a STATIC SELECT's or MULTI_SELECT's own; absent for a HOST one, whose options the product signs per customer (§7), and every other type.
 */
export interface TicketDataCatalogField {
  readonly fieldId: string;
  readonly key: string;
  readonly label: string;
  readonly type: CustomFieldDefinitionType;
  readonly archived: boolean;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}

/** The catalog a product's ticket data is named with (ADR-0104 §5, `list_ticket_fields`, and §6, the filters of `search_tickets`). */
export interface TicketDataCatalog {
  readonly tags: readonly TicketDataTag[];
  readonly fields: readonly TicketDataCatalogField[];
}

/**
 * Application port: the reader of the ticket data on the ticketing side (ADR-0104 §2, §4), so an integration never reads the products or contacts stores itself.
 * It decides nothing: whoever asks has already checked, through the ticket's own use cases and the two keys of the kind, that it may hand the data out.
 */
export interface TicketDataReader {
  /**
   * The ticket data of the ticket; `None` for a ticket that does not exist and for one without a product (triage), which has none. `fileNames` (ADR-0143 §10):
   * also the names, type and size of the files of its shared `FILE` fields, which the caller asks for only when the public messages key passes too; without it
   * a `FILE` field has its count alone and no attachment row is read.
   */
  dataOf(ticketId: string, options?: { readonly fileNames?: boolean }): Promise<Option<TicketData>>;
  /** The catalog of the product; empty for a product without tags or fields and for an unknown one. */
  catalogOf(productId: string): Promise<TicketDataCatalog>;
}
