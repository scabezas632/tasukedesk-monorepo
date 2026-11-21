import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import type { ContactRepository } from '../../contacts/domain/contact.repository.js';
import type { EscalationRepository } from '../../escalations/domain/escalation.repository.js';
import type { ProductRepository } from '../../products/domain/product.repository.js';
import { withoutAddresses } from '../../ticketing/application/customer-address-redaction.js';
import type { AgentDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { CustomFieldFormDirectory } from '../../ticketing/application/ports/custom-field-form.directory.js';
import { integrationCustomFieldsOf } from '../../ticketing/application/integration-custom-fields.js';
import type { AttachmentRepository } from '../../ticketing/domain/attachment.repository.js';
import type { MessageRepository } from '../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../ticketing/domain/ticket.repository.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TicketSnapshot } from '../../ticketing/domain/ticket.js';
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

/**
 * `TicketDigests` over the stores of the ticketing, products and contacts contexts and the identity context's agent names: what a thread may say, read in
 * the organization of the task. The contact's e-mail never leaves here (golden rule 7): it is read only to replace its exact occurrences in every text a person
 * wrote (the subject, a mirrored message, a note of an escalation) by a mark, whatever the integration content setting says (ADR-0070 §6), so the Slack
 * context never holds it. Both addresses count: the one the ticket kept and the one the contact has now. A name that cannot be found is left out.
 */
export class StoreTicketDigests implements TicketDigests, TicketSharedFields {
  private readonly mark: string;
  private readonly imageLabel: (alt: string) => string;

  constructor(
    private readonly sources: TicketDigestSources,
    private readonly locale: SlackLocale,
  ) {
    this.mark = EMAIL_MARK[locale];
    this.imageLabel = IMAGE_LABEL[locale];
  }

  /**
   * ADR-0118 §12, Q11: the shared custom field values of a ticket by its product's catalog read now, a CHECKBOX in the installation's language. A TEXT is what a
   * person wrote, and so may be an option label a product signed: the contact's e-mail is replaced in every text, as everywhere else here (ADR-0070 §6).
   */
  async sharedFieldsOf(ticketId: string): Promise<readonly SharedFieldDigest[]> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone()) return [];
    const ticket = found.unwrap().toSnapshot();
    if (ticket.productId === null || ticket.customFields.length === 0) return [];
    const shared = integrationCustomFieldsOf(await this.sources.customFields.catalogOf(ticket.productId), ticket.customFields, this.locale);
    if (shared.length === 0) return [];
    const addresses = await this.addressesOf([ticket]);
    return shared.map((field) => ({ label: withoutAddresses(field.label, addresses, this.mark), text: withoutAddresses(field.text, addresses, this.mark), writtenByPerson: field.type === 'TEXT' }));
  }

  async ticketOf(ticketId: string): Promise<TicketDigest | undefined> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone()) return undefined;
    const ticket = found.unwrap().toSnapshot();
    const product = ticket.productId === null ? undefined : await this.sources.products.findById(ticket.productId);
    const company = ticket.contact.companyId === null ? undefined : await this.sources.companies.findById(ticket.contact.companyId);
    const assignee = ticket.assigneeId === null ? undefined : await this.sources.agents.displayNameOf(ticket.assigneeId);
    const statusCategory: StatusCategory | null = ticket.state.type === 'PRODUCT' ? ticket.state.statusCategory : null;
    const addresses = await this.addressesOf([ticket]);
    return {
      id: ticket.id,
      number: ticket.number,
      productId: ticket.productId,
      productName: product?.isSome() === true ? product.unwrap().toSnapshot().name : null,
      subject: this.redacted(ticket.subject ?? (ticket.excerpt === '' ? null : ticket.excerpt), addresses),
      // Golden rule 7: a sender may set the name to the address itself (`From: "ana@cliente.cl" <ana@cliente.cl>`), and a company is named by a person.
      contactName: withoutAddresses(ticket.contact.displayName, addresses, this.mark),
      companyName: this.redacted(company?.isSome() === true ? company.unwrap().toSnapshot().name : null, addresses),
      assigneeName: assignee?.isSome() === true ? assignee.unwrap() : null,
      statusCategory,
    };
  }

  async escalationNoteOf(escalationId: string, noteId: string): Promise<EscalationNoteDigest | undefined> {
    const found = await this.sources.escalations.findById(escalationId);
    if (found.isNone()) return undefined;
    const escalation = found.unwrap();
    const note = escalation.toSnapshot().notes.find((candidate) => candidate.id === noteId);
    if (note === undefined) return undefined;
    const name = await this.sources.agents.displayNameOf(note.authorId);
    const body = withoutAddresses(note.body, await this.addressesOfTickets(escalation.ticketIds), this.mark);
    return { ticketIds: escalation.ticketIds, authorName: name.isSome() ? name.unwrap() : null, body };
  }

  async escalationStepOf(escalationId: string, step: EscalationStep, exact: EscalationStepRef = {}): Promise<EscalationStepDigest | undefined> {
    const found = await this.sources.escalations.findById(escalationId);
    if (found.isNone()) return undefined;
    const escalation = found.unwrap();
    const text = stepTextOf(escalation.toSnapshot(), step, exact);
    if (text === undefined) return undefined;
    const addresses = await this.addressesOfTickets(escalation.ticketIds);
    const clean = (value: string): string => withoutAddresses(value, addresses, this.mark);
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
    if (message.attachmentIds.length === 0) return [];
    const files = new Map((await this.sources.attachments.findByIds(message.attachmentIds)).map((file) => [file.toSnapshot().id, file.toSnapshot().filename]));
    const ticket = await this.sources.tickets.findById(message.ticketId);
    const addresses = ticket.isSome() ? await this.addressesOf([ticket.unwrap().toSnapshot()]) : [];
    return message.attachmentIds.flatMap((id) => {
      const name = files.get(id);
      return name === undefined || name === null ? [] : [withoutAddresses(name, addresses, this.mark)];
    });
  }

  async messageOf(messageId: string): Promise<MessageDigest | undefined> {
    const found = await this.sources.messages.findById(messageId);
    if (found.isNone()) return undefined;
    const message = found.unwrap().toSnapshot();
    // ADR-0073 §2: a customer e-mail is mirrored without its detected signature, cut in ticketing before the address replacement of what stays. ADR-0087 §9:
    // Slack never interprets the panel's markdown: a MARKDOWN message is mirrored as its plain text (no marks, links as `text <address>`, files by their
    // name, images by a label), which the thread composer escapes like any text; the thread already links the ticket in the panel.
    const text = found.unwrap().bodyFormat === 'MARKDOWN' ? found.unwrap().plainText(this.imageLabel) : found.unwrap().textWithoutSignature();
    const foundTicket = await this.sources.tickets.findById(message.ticketId);
    const ticket = foundTicket.isSome() ? foundTicket.unwrap().toSnapshot() : undefined;
    const addresses = ticket === undefined ? [] : await this.addressesOf([ticket]);
    let authorName: string | null;
    if (message.author.type === 'AGENT') {
      const name = await this.sources.agents.displayNameOf(message.author.id);
      authorName = name.isSome() ? name.unwrap() : null;
    } else if (message.author.type === 'AUTOMATION') {
      authorName = null; // ADR-0085 §3: a note of a rule, mirrored as support's without a person's name (the rule's name is configuration, not looked up here)
    } else {
      authorName = ticket !== undefined && ticket.contactId === message.author.id ? withoutAddresses(ticket.contact.displayName, addresses, this.mark) : null;
    }
    return {
      ticketId: message.ticketId,
      visibility: message.visibility,
      author: message.author.type === 'AGENT' || message.author.type === 'AUTOMATION' ? 'AGENT' : 'CUSTOMER',
      authorName,
      body: withoutAddresses(text, addresses, this.mark),
      attachments: message.attachmentIds.length,
    };
  }

  private redacted(text: string | null, addresses: readonly string[]): string | null {
    return text === null ? null : withoutAddresses(text, addresses, this.mark);
  }

  /** The addresses of the contacts of these tickets: as each ticket kept it, and as its contact has it now (a contact that is gone adds none). */
  private async addressesOf(tickets: readonly TicketSnapshot[]): Promise<readonly string[]> {
    const addresses = new Set<string>();
    for (const ticket of tickets) {
      addresses.add(ticket.contact.email);
      const contact = await this.sources.contacts.findById(ticket.contactId);
      if (contact.isSome()) addresses.add(contact.unwrap().toSnapshot().email);
    }
    return [...addresses];
  }

  private async addressesOfTickets(ticketIds: readonly string[]): Promise<readonly string[]> {
    const tickets: TicketSnapshot[] = [];
    for (const ticketId of ticketIds) {
      const found = await this.sources.tickets.findById(ticketId);
      if (found.isSome()) tickets.push(found.unwrap().toSnapshot());
    }
    return this.addressesOf(tickets);
  }
}
