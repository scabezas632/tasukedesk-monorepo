import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import type { ContactRepository } from '../../contacts/domain/contact.repository.js';
import type { EscalationRepository } from '../../escalations/domain/escalation.repository.js';
import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { AgentDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { CustomFieldFormDirectory } from '../../ticketing/application/ports/custom-field-form.directory.js';
import { integrationCustomFieldsOf, plainFileNameOf } from '../../ticketing/application/integration-custom-fields.js';
import type { AttachmentRepository } from '../../ticketing/domain/attachment.repository.js';
import type { MessageRepository } from '../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../ticketing/domain/ticket.repository.js';
import type { TicketCustomFieldValue } from '../../ticketing/domain/ticket-custom-fields.js';
import type { TicketTexts } from '../../ticketing/application/ports/ticket-texts.reader.js';
import { StoreTicketTexts } from '../../ticketing/infrastructure/store-ticket-texts.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { EscalationNoteDigest, EscalationStep, EscalationStepDigest, EscalationStepRef, EscalationStepText, MessageDigest, SharedFieldDigest, TicketDigest, TicketDigests, TicketSharedFields } from '../application/ports/slack-threads.js';
import type { EscalationSnapshot } from '../../escalations/domain/escalation.js';
import type { SlackLocale } from './slack.config.js';

export interface TicketDigestSources {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly products: ProductRepository;
  readonly companies: CompanyRepository;
  readonly agents: AgentDirectory;
  readonly escalations: Pick<EscalationRepository, 'findById'>;
  readonly contacts: Pick<ContactRepository, 'findById'>;
  readonly attachments: Pick<AttachmentRepository, 'findByIds'>;
  /** ADR-0118 §12: the product's custom field catalog as ticketing reads it (labels and `sharedWithIntegrations` included). */
  readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf'>;
}

/** ADR-0070 §6: what stands for the customer's e-mail in a text posted to Slack, in the installation's language. */
const EMAIL_MARK: Record<SlackLocale, string> = { es: '[correo del cliente]', en: "[customer's e-mail]" };

/** ADR-0087 §9: how an inline image of a message written in the panel reads in Slack (never the image), in the installation's language. */
const IMAGE_LABEL: Record<SlackLocale, (alt: string) => string> = { es: (alt) => `[imagen: ${alt}]`, en: (alt) => `[image: ${alt}]` };


/**
 * ADR-0070 §2: the text of a step as the escalation keeps it now. A closing text only for the way it closed; a question or an answer only of the request the
 * update names, and a redirection's reason only of the leg it names: never «the last one».
 */
function stepTextOf(escalation: EscalationSnapshot, step: EscalationStep, exact: EscalationStepRef): EscalationStepText | undefined {
  const text = (value: string | null | undefined): EscalationStepText | undefined => (value === null || value === undefined ? undefined : { kind: 'TEXT', text: value });
  const request = exact.requestId === undefined ? undefined : escalation.informationRequests.find((candidate) => candidate.id === exact.requestId);
  switch (step) {
    case 'OPENED':
      return { kind: 'REASON_AND_SUMMARY', reason: escalation.reason, summary: escalation.summary };
    case 'INFORMATION_REQUESTED':
      return text(request?.question);
    case 'INFORMATION_PROVIDED':
      return text(request?.answer);
    case 'REDIRECTED':
      // The first leg is the opening's; redirection N started leg N.
      return exact.leg === undefined || exact.leg < 1 ? undefined : text(escalation.legs[exact.leg]?.reason);
    case 'RESOLVED':
    case 'RETURNED':
      return escalation.closure?.kind === step ? text(escalation.closure.text) : undefined;
    case 'TAKEN':
    case 'ASSIGNED':
    case 'RELEASED':
      return undefined;
  }
}

const redactedOrNull = (text: string | null, redact: (text: string) => string): string | null => (text === null ? null : redact(text));

/**
 * `TicketDigests` over the stores of the ticketing, products and contacts contexts and the identity context's agent names: what a thread may say, read in
 * the organization of the task. Every text a person wrote (the subject, a mirrored message, a note of an escalation) is taken through the shared reader of
 * ticketing and contacts (`TicketTexts`, ADR-0104 §4), which replaces the contact's exact e-mails by a mark whatever the integration content setting says
 * (ADR-0070 §6), so the Slack context never holds them. A name that cannot be found is left out. Of a ticket whose data are frozen nothing is said, as if it
 * were not there (ADR-0191 §5), nor of the escalations opened from it, whose texts speak of the same customer.
 */
export class StoreTicketDigests implements TicketDigests, TicketSharedFields {
  private readonly mark: string;
  private readonly imageLabel: (alt: string) => string;
  private readonly texts: TicketTexts;

  constructor(
    private readonly sources: TicketDigestSources,
    private readonly locale: SlackLocale,
  ) {
    this.mark = EMAIL_MARK[locale];
    this.imageLabel = IMAGE_LABEL[locale];
    this.texts = new StoreTicketTexts(sources);
  }

  /**
   * ADR-0118 §12, Q11: the shared custom field values of a ticket by its product's catalog read now, a CHECKBOX in the installation's language. A TEXT is what a
   * person wrote, and so may be an option label a product signed: the contact's e-mail is replaced in every text, as everywhere else here (ADR-0070 §6).
   */
  async sharedFieldsOf(ticketId: string): Promise<readonly SharedFieldDigest[]> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone() || found.unwrap().frozen) return [];
    const ticket = found.unwrap().toSnapshot();
    if (ticket.productId === null || ticket.customFields.length === 0) return [];
    const shared = integrationCustomFieldsOf(await this.sources.customFields.catalogOf(ticket.productId), ticket.customFields, this.locale);
    if (shared.length === 0) return [];
    const { redact } = await this.texts.redactionOfTickets([ticket], this.mark);
    // A failed lookup of the attachment rows leaves the count alone (no names), never the whole read: the same fail-closed path as the MCP reader.
    const names = await this.fileNamesOf(ticket.id, ticket.customFields, shared).catch(() => new Map<string, readonly string[]>());
    return shared.map((field) => ({
      label: redact(field.label),
      text: redact(field.text),
      writtenByPerson: field.type === 'TEXT',
      ...(names.get(field.fieldId) === undefined ? {} : { fileNames: (names.get(field.fieldId) as readonly string[]).map((name) => redact(name)) }),
    }));
  }

  /**
   * ADR-0143 §10: the names of the files each shared FILE field holds, in the order of its value, read from the attachment rows in one query: only a row of this
   * ticket that is in THAT field now (the rule of the ticket view), and never an expired one (it has no name). A field with no name left has no entry.
   */
  private async fileNamesOf(ticketId: string, values: readonly TicketCustomFieldValue[], shared: readonly { readonly fieldId: string }[]): Promise<Map<string, readonly string[]>> {
    const wanted = new Set(shared.map((field) => field.fieldId));
    const listed = values.filter((value) => value.type === 'FILE' && wanted.has(value.fieldId) && Array.isArray(value.value));
    const ids = listed.flatMap((value) => value.value as readonly string[]);
    const named = new Map<string, readonly string[]>();
    if (ids.length === 0) return named;
    const rows = new Map((await this.sources.attachments.findByIds(ids)).map((row) => [row.toSnapshot().id, row]));
    for (const value of listed) {
      const names = (value.value as readonly string[]).flatMap((id) => {
        const row = rows.get(id);
        const filename = row?.toSnapshot().filename;
        return row === undefined || row.toSnapshot().ticketId !== ticketId || row.customFieldId !== value.fieldId || filename === null || filename === undefined ? [] : [plainFileNameOf(filename)];
      });
      if (names.length > 0) named.set(value.fieldId, names);
    }
    return named;
  }

  async ticketOf(ticketId: string): Promise<TicketDigest | undefined> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone() || found.unwrap().frozen) return undefined;
    const ticket = found.unwrap().toSnapshot();
    const product = ticket.productId === null ? undefined : await this.sources.products.findById(ticket.productId);
    const company = ticket.contact.companyId === null ? undefined : await this.sources.companies.findById(ticket.contact.companyId);
    const assignee = ticket.assigneeId === null ? undefined : await this.sources.agents.displayNameOf(ticket.assigneeId);
    const statusCategory: StatusCategory | null = ticket.state.type === 'PRODUCT' ? ticket.state.statusCategory : null;
    const { redact } = await this.texts.redactionOfTickets([ticket], this.mark);
    return {
      id: ticket.id,
      number: ticket.number,
      productId: ticket.productId,
      productName: product?.isSome() === true ? product.unwrap().toSnapshot().name : null,
      subject: redactedOrNull(ticket.subject ?? (ticket.excerpt === '' ? null : ticket.excerpt), redact),
      excerptAsSubject: ticket.subject === null && ticket.excerpt !== '',
      // Golden rule 7: a sender may set the name to the address itself (`From: "ana@cliente.cl" <ana@cliente.cl>`), and a company is named by a person.
      contactName: redact(ticket.contact.displayName),
      companyName: redactedOrNull(company?.isSome() === true ? company.unwrap().toSnapshot().name : null, redact),
      assigneeName: assignee?.isSome() === true ? assignee.unwrap() : null,
      statusCategory,
    };
  }

  private async isFrozen(ticketId: string): Promise<boolean> {
    const found = await this.sources.tickets.findById(ticketId);
    return found.isSome() && found.unwrap().frozen;
  }

  /** ADR-0138: the first public message of the ticket, in the order the messages were written (the request that opened it). */
  async openingMessageIdOf(ticketId: string): Promise<string | undefined> {
    const [first] = await this.sources.messages.findByTicket(ticketId, { visibility: 'PUBLIC' });
    return first?.toSnapshot().id;
  }

  async escalationNoteOf(escalationId: string, noteId: string): Promise<EscalationNoteDigest | undefined> {
    const found = await this.sources.escalations.findById(escalationId);
    if (found.isNone()) return undefined;
    const escalation = found.unwrap();
    const note = escalation.toSnapshot().notes.find((candidate) => candidate.id === noteId);
    if (note === undefined || (await this.isFrozen(escalation.originTicketId))) return undefined;
    const name = await this.sources.agents.displayNameOf(note.authorId);
    const body = (await this.texts.redactionOf(escalation.ticketIds, this.mark)).redact(note.body);
    return { ticketIds: escalation.ticketIds, authorName: name.isSome() ? name.unwrap() : null, body };
  }

  async escalationStepOf(escalationId: string, step: EscalationStep, exact: EscalationStepRef = {}): Promise<EscalationStepDigest | undefined> {
    const found = await this.sources.escalations.findById(escalationId);
    if (found.isNone()) return undefined;
    const escalation = found.unwrap();
    const text = stepTextOf(escalation.toSnapshot(), step, exact);
    if (text === undefined || (await this.isFrozen(escalation.originTicketId))) return undefined;
    const { redact: clean } = await this.texts.redactionOf(escalation.ticketIds, this.mark);
    return {
      ticketIds: escalation.ticketIds,
      text: text.kind === 'TEXT' ? { kind: 'TEXT', text: clean(text.text) } : { kind: 'REASON_AND_SUMMARY', reason: clean(text.reason), summary: clean(text.summary) },
    };
  }

  /** ADR-0070 §2: the names of the files of a message, in the order the message gives them, with the e-mail replaced (a name is what a person wrote). */
  async attachmentNamesOf(messageId: string): Promise<readonly string[]> {
    const found = await this.sources.messages.findById(messageId);
    if (found.isNone()) return [];
    const message = found.unwrap().toSnapshot();
    if (message.attachmentIds.length === 0 || (await this.isFrozen(message.ticketId))) return [];
    const files = new Map((await this.sources.attachments.findByIds(message.attachmentIds)).map((file) => [file.toSnapshot().id, file.toSnapshot().filename]));
    const { redact } = await this.texts.redactionOf([message.ticketId], this.mark);
    return message.attachmentIds.flatMap((id) => {
      const name = files.get(id);
      return name === undefined || name === null ? [] : [redact(name)];
    });
  }

  async messageOf(messageId: string): Promise<MessageDigest | undefined> {
    const found = await this.sources.messages.findById(messageId);
    if (found.isNone()) return undefined;
    const message = found.unwrap().toSnapshot();
    const foundTicket = await this.sources.tickets.findById(message.ticketId);
    if (foundTicket.isSome() && foundTicket.unwrap().frozen) return undefined;
    const ticket = foundTicket.isSome() ? foundTicket.unwrap().toSnapshot() : undefined;
    const redaction = await this.texts.redactionOfTickets(ticket === undefined ? [] : [ticket], this.mark);
    // ADR-0073 §2: a customer e-mail is mirrored without its detected signature (the quote stays, as before ADR-0104), cut in ticketing before the address
    // replacement of what stays. ADR-0087 §9: Slack never interprets the panel's markdown: a MARKDOWN message is mirrored as its plain text (no marks, links
    // as `text <address>`, files by their name, images by a label), which the thread composer escapes like any text; the thread already links the ticket.
    const { text: body } = redaction.messageText(found.unwrap(), { cut: 'SIGNATURE', image: this.imageLabel });
    let authorName: string | null;
    if (message.author.type === 'AGENT') {
      const name = await this.sources.agents.displayNameOf(message.author.id);
      authorName = name.isSome() ? name.unwrap() : null;
    } else if (message.author.type === 'AUTOMATION' || message.author.type === 'INTEGRATION') {
      // ADR-0085 §3: a note of a rule, mirrored as support's without a person's name (the rule's name is configuration, not looked up here). ADR-0126 §3: the
      // note an integration (Linear) left, the same way: it is no person, and never the customer, whatever id its connection has.
      authorName = null;
    } else {
      authorName = ticket !== undefined && ticket.contactId === message.author.id ? redaction.redact(ticket.contact.displayName) : null;
    }
    return {
      ticketId: message.ticketId,
      visibility: message.visibility,
      author: message.author.type === 'AGENT' || message.author.type === 'AUTOMATION' || message.author.type === 'INTEGRATION' ? 'AGENT' : 'CUSTOMER',
      authorName,
      body,
      attachments: message.attachmentIds.length,
    };
  }
}
