import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ThreadComposer, ThreadParentView, ThreadReplyView } from '../../application/ports/slack-threads.js';
import type { SlackLocale } from '../slack.config.js';

/** Slack's limit for the text of one message is 40,000 characters; a mirrored message is cut well before, with a mark. */
export const MAX_MIRRORED_CHARACTERS = 3_000;

const COPY = {
  es: {
    category: { NEW: 'Nuevo', OPEN: 'Abierto', WAITING_CUSTOMER: 'Esperando al cliente', ON_HOLD: 'En espera', SOLVED: 'Resuelto', CLOSED: 'Cerrado' },
    triage: 'En triage',
    noSubject: '(sin asunto)',
    customer: 'Cliente',
    status: 'Estado',
    open: 'Abrir en Tasuke Desk',
    assigned: (name: string) => `:bust_in_silhouette: Asignado a ${name}`,
    unassignedName: 'un agente',
    statusChanged: (category: string) => `:arrows_counterclockwise: Estado: ${category}`,
    reopened: ':leftwards_arrow_with_hook: Reabierto por un mensaje del cliente',
    discarded: ':wastebasket: Ticket descartado',
    triagedAway: (product: string | null) => `:arrow_right: Clasificado${product === null ? '' : ` en ${product}`}: sigue en el canal del producto`,
    customerWrote: (name: string | null) => `:speech_balloon: ${name ?? 'El cliente'} escribió:`,
    customerWroteExternal: ':speech_balloon: El cliente escribió (léelo en Tasuke Desk)',
    note: (name: string | null) => `:memo: Nota interna${name === null ? '' : ` de ${name}`}:`,
    replySent: (name: string | null) => `:outbox_tray: Respuesta enviada al cliente${name === null ? '' : ` por ${name}`}:`,
    replySentExternal: ':outbox_tray: Se respondió al cliente (léelo en Tasuke Desk)',
    attachments: (count: number) => `_${count} ${count === 1 ? 'adjunto' : 'adjuntos'} en Tasuke Desk_`,
    cut: '_(continúa en Tasuke Desk)_',
    escalation: {
      OPENED: ':arrow_heading_up: Ticket derivado a un equipo especialista',
      TAKEN: ':raising_hand: El equipo especialista tomó la derivación',
      INFORMATION_REQUESTED: ':question: El equipo especialista pidió información a la mesa de ayuda',
      INFORMATION_PROVIDED: ':speech_balloon: La mesa de ayuda respondió a la derivación',
      REDIRECTED: ':twisted_rightwards_arrows: Derivación redirigida a otro equipo',
      RESOLVED: ':white_check_mark: Derivación resuelta: la mesa de ayuda tiene algo que contarle al cliente',
      RETURNED: ':leftwards_arrow_with_hook: Derivación devuelta a la mesa de ayuda',
    },
  },
  en: {
    category: { NEW: 'New', OPEN: 'Open', WAITING_CUSTOMER: 'Waiting on customer', ON_HOLD: 'On hold', SOLVED: 'Solved', CLOSED: 'Closed' },
    triage: 'In triage',
    noSubject: '(no subject)',
    customer: 'Customer',
    status: 'Status',
    open: 'Open in Tasuke Desk',
    assigned: (name: string) => `:bust_in_silhouette: Assigned to ${name}`,
    unassignedName: 'an agent',
    statusChanged: (category: string) => `:arrows_counterclockwise: Status: ${category}`,
    reopened: ':leftwards_arrow_with_hook: Reopened by a customer message',
    discarded: ':wastebasket: Ticket discarded',
    triagedAway: (product: string | null) => `:arrow_right: Classified${product === null ? '' : ` into ${product}`}: it continues in the product's channel`,
    customerWrote: (name: string | null) => `:speech_balloon: ${name ?? 'The customer'} wrote:`,
    customerWroteExternal: ':speech_balloon: The customer wrote (read it in Tasuke Desk)',
    note: (name: string | null) => `:memo: Internal note${name === null ? '' : ` by ${name}`}:`,
    replySent: (name: string | null) => `:outbox_tray: Reply sent to the customer${name === null ? '' : ` by ${name}`}:`,
    replySentExternal: ':outbox_tray: The customer was answered (read it in Tasuke Desk)',
    attachments: (count: number) => `_${count} ${count === 1 ? 'attachment' : 'attachments'} in Tasuke Desk_`,
    cut: '_(continues in Tasuke Desk)_',
    escalation: {
      OPENED: ':arrow_heading_up: Ticket escalated to a specialist team',
      TAKEN: ':raising_hand: The specialist team took the escalation',
      INFORMATION_REQUESTED: ':question: The specialist team asked the help desk for information',
      INFORMATION_PROVIDED: ':speech_balloon: The help desk answered the escalation',
      REDIRECTED: ':twisted_rightwards_arrows: Escalation redirected to another team',
      RESOLVED: ':white_check_mark: Escalation resolved: the help desk has something to tell the customer',
      RETURNED: ':leftwards_arrow_with_hook: Escalation returned to the help desk',
    },
  },
} as const;

/** Text a person wrote, made inert for mrkdwn: no link, mention (`<!channel>`) or user tag can be forged through it. */
export const escapeMrkdwn = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const quote = (text: string): string => text.split('\n').map((line) => `> ${line}`).join('\n');

/**
 * Writes the threads in Slack mrkdwn, in the installation's language (`SLACK_LOCALE`), with a link to the ticket in the panel when `PUBLIC_URL` is known.
 * It writes what the view holds and nothing else: what an audience may see was decided before (`PostSlackThreadUpdate`). Every text a person wrote is
 * escaped, so it cannot mention a channel or forge a link.
 */
export class MrkdwnThreadComposer implements ThreadComposer {
  private readonly copy;

  constructor(
    locale: SlackLocale,
    private readonly panelUrl: string | undefined,
  ) {
    this.copy = COPY[locale];
  }

  parent(view: ThreadParentView): string {
    const lines = [`*${escapeMrkdwn(view.number)}*${view.audience === 'INTERNAL' ? ` · ${escapeMrkdwn(view.subject ?? this.copy.noSubject)}` : ''}`];
    if (view.audience === 'INTERNAL') lines.push(`${this.copy.customer}: ${escapeMrkdwn(view.contactName)}${view.companyName === null ? '' : ` (${escapeMrkdwn(view.companyName)})`}`);
    lines.push(`${this.copy.status}: ${view.inTriage || view.statusCategory === null ? this.copy.triage : this.category(view.statusCategory)}`);
    const link = this.linkTo(view.ticketId, view.inTriage);
    if (link !== undefined) lines.push(link);
    return lines.join('\n');
  }

  reply(view: ThreadReplyView): string {
    const copy = this.copy;
    switch (view.kind) {
      case 'ASSIGNED':
        return copy.assigned(escapeMrkdwn(view.assigneeName ?? copy.unassignedName));
      case 'STATUS_CHANGED':
        return copy.statusChanged(this.category(view.to));
      case 'REOPENED':
        return copy.reopened;
      case 'DISCARDED':
        return copy.discarded;
      case 'TRIAGED_AWAY':
        return copy.triagedAway(view.productName === null ? null : escapeMrkdwn(view.productName));
      case 'CUSTOMER_MESSAGE':
      case 'INTERNAL_NOTE':
      case 'REPLY_SENT':
        return this.mirrored(view);
      case 'ESCALATION':
        return copy.escalation[view.event];
    }
  }

  private mirrored(view: Extract<ThreadReplyView, { kind: 'CUSTOMER_MESSAGE' | 'INTERNAL_NOTE' | 'REPLY_SENT' }>): string {
    const copy = this.copy;
    if (view.body === undefined) return view.kind === 'REPLY_SENT' ? copy.replySentExternal : copy.customerWroteExternal; // an external channel: the fact only
    const name = view.authorName === undefined || view.authorName === null ? null : escapeMrkdwn(view.authorName);
    const heading = view.kind === 'CUSTOMER_MESSAGE' ? copy.customerWrote(name) : view.kind === 'INTERNAL_NOTE' ? copy.note(name) : copy.replySent(name);
    // Cut in characters (code points), never inside a surrogate pair: an emoji is kept whole or left out.
    const characters = Array.from(view.body);
    const cut = characters.length > MAX_MIRRORED_CHARACTERS;
    const lines = [heading, quote(escapeMrkdwn(cut ? characters.slice(0, MAX_MIRRORED_CHARACTERS).join('') : view.body))];
    if (cut) lines.push(copy.cut);
    if ((view.attachments ?? 0) > 0) lines.push(copy.attachments(view.attachments ?? 0));
    return lines.join('\n');
  }

  private category(category: StatusCategory): string {
    return this.copy.category[category];
  }

  private linkTo(ticketId: string, inTriage: boolean): string | undefined {
    if (this.panelUrl === undefined) return undefined;
    return `<${this.panelUrl}/${inTriage ? 'triage' : 'inbox'}/${encodeURIComponent(ticketId)}|${this.copy.open}>`;
  }
}
