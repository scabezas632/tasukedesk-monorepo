import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { EscalationStepContent, MirroredFiles, SlackBlock, ThreadActions, ThreadComposer, ThreadParentField, ThreadParentView, ThreadReplyView } from '../../application/ports/slack-threads.js';
import { actionValueOf, SlackAction } from '../inbound/slack-actions.js';
import type { SlackLocale } from '../slack.config.js';
import { plainFileNameOf } from '../../../ticketing/application/integration-custom-fields.js';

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
    escalationNote: (name: string | null) => `:pushpin: Nota de la derivación${name === null ? '' : ` de ${name}`}:`,
    replySent: (name: string | null) => `:outbox_tray: Respuesta enviada al cliente${name === null ? '' : ` por ${name}`}:`,
    replySentExternal: ':outbox_tray: Se respondió al cliente (léelo en Tasuke Desk)',
    attachments: (count: number) => `_${count} ${count === 1 ? 'adjunto' : 'adjuntos'} en Tasuke Desk_`,
    cut: '_(continúa en Tasuke Desk)_',
    files: '_Adjuntos:_',
    moreFiles: (count: number) => `_y ${count} más_`,
    moreFields: (count: number) => `_y ${count} ${count === 1 ? 'campo más' : 'campos más'} en Tasuke Desk_`,
    stepReason: '*Motivo*',
    stepSummary: '*Resumen*',
    stepRedirectReason: '*Motivo de la redirección*',
    releasedByAgent: ':warning: Se soltó la derivación y espera que alguien del equipo la tome',
    escalationToTeam: { OPENED: ':arrow_heading_up: Derivación recibida por este equipo', REDIRECTED: ':twisted_rightwards_arrows: Derivación redirigida a este equipo' },
    buttons: {
      [SlackAction.TAKE_TICKET]: 'Tomar',
      [SlackAction.ESCALATE]: 'Derivar',
      [SlackAction.CHANGE_STATUS]: 'Cambiar estado',
      [SlackAction.REPLY]: 'Responder al cliente',
      [SlackAction.TAKE_ESCALATION]: 'Tomar derivación',
      [SlackAction.REQUEST_INFORMATION]: 'Solicitar información',
      [SlackAction.RETURN_ESCALATION]: 'Devolver',
      [SlackAction.REDIRECT_ESCALATION]: 'Redirigir',
      [SlackAction.ADD_ESCALATION_NOTE]: 'Nota a la derivación',
      [SlackAction.PROVIDE_ESCALATION_INFORMATION]: 'Responder a la derivación',
    },
    escalation: {
      OPENED: ':arrow_heading_up: Ticket derivado a un equipo especialista',
      TAKEN: ':raising_hand: El equipo especialista tomó la derivación',
      ASSIGNED: ':bust_in_silhouette: La derivación se asignó a un miembro del equipo especialista',
      INFORMATION_REQUESTED: ':question: El equipo especialista pidió información a la mesa de ayuda',
      INFORMATION_PROVIDED: ':speech_balloon: La mesa de ayuda respondió a la derivación',
      REDIRECTED: ':twisted_rightwards_arrows: Derivación redirigida a otro equipo',
      RESOLVED: ':white_check_mark: Derivación resuelta: la mesa de ayuda tiene algo que contarle al cliente',
      RETURNED: ':leftwards_arrow_with_hook: Derivación devuelta a la mesa de ayuda',
      RELEASED: ':arrows_counterclockwise: La derivación volvió sin tomar a la cola del equipo especialista',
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
    escalationNote: (name: string | null) => `:pushpin: Escalation note${name === null ? '' : ` by ${name}`}:`,
    replySent: (name: string | null) => `:outbox_tray: Reply sent to the customer${name === null ? '' : ` by ${name}`}:`,
    replySentExternal: ':outbox_tray: The customer was answered (read it in Tasuke Desk)',
    attachments: (count: number) => `_${count} ${count === 1 ? 'attachment' : 'attachments'} in Tasuke Desk_`,
    cut: '_(continues in Tasuke Desk)_',
    files: '_Attachments:_',
    moreFiles: (count: number) => `_and ${count} more_`,
    moreFields: (count: number) => `_and ${count} more ${count === 1 ? 'field' : 'fields'} in Tasuke Desk_`,
    stepReason: '*Reason*',
    stepSummary: '*Summary*',
    stepRedirectReason: '*Reason for the redirection*',
    releasedByAgent: ':warning: The escalation was released and waits for someone on the team to take it',
    escalationToTeam: { OPENED: ':arrow_heading_up: Escalation received by this team', REDIRECTED: ':twisted_rightwards_arrows: Escalation redirected to this team' },
    buttons: {
      [SlackAction.TAKE_TICKET]: 'Take',
      [SlackAction.ESCALATE]: 'Escalate',
      [SlackAction.CHANGE_STATUS]: 'Change status',
      [SlackAction.REPLY]: 'Reply to customer',
      [SlackAction.TAKE_ESCALATION]: 'Take escalation',
      [SlackAction.REQUEST_INFORMATION]: 'Request information',
      [SlackAction.RETURN_ESCALATION]: 'Return',
      [SlackAction.REDIRECT_ESCALATION]: 'Redirect',
      [SlackAction.ADD_ESCALATION_NOTE]: 'Note to the escalation',
      [SlackAction.PROVIDE_ESCALATION_INFORMATION]: 'Answer the escalation',
    },
    escalation: {
      OPENED: ':arrow_heading_up: Ticket escalated to a specialist team',
      TAKEN: ':raising_hand: The specialist team took the escalation',
      ASSIGNED: ':bust_in_silhouette: The escalation was assigned to a member of the specialist team',
      INFORMATION_REQUESTED: ':question: The specialist team asked the help desk for information',
      INFORMATION_PROVIDED: ':speech_balloon: The help desk answered the escalation',
      REDIRECTED: ':twisted_rightwards_arrows: Escalation redirected to another team',
      RESOLVED: ':white_check_mark: Escalation resolved: the help desk has something to tell the customer',
      RETURNED: ':leftwards_arrow_with_hook: Escalation returned to the help desk',
      RELEASED: ':arrows_counterclockwise: The escalation went back, untaken, to the specialist team queue',
    },
  },
} as const;

/** Text a person wrote, made inert for mrkdwn: no link, mention (`<!channel>`) or user tag can be forged through it. */
export const escapeMrkdwn = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** SP-19: the buttons of each kind of thread, in order (ADR-0054 §6, ADR-0055 §7). */
const TICKET_BUTTONS = [SlackAction.TAKE_TICKET, SlackAction.ESCALATE, SlackAction.CHANGE_STATUS, SlackAction.REPLY] as const;
const ESCALATION_BUTTONS = [SlackAction.TAKE_ESCALATION, SlackAction.REQUEST_INFORMATION, SlackAction.RETURN_ESCALATION, SlackAction.REDIRECT_ESCALATION] as const;

/**
 * Slack refuses a section block whose text passes 3000 characters (`invalid_blocks`). The parent's fields a person wrote are cut, escaped, to these lengths:
 * with the number, the labels and a panel link the parent stays well within it.
 */
export const MAX_SECTION_CHARACTERS = 3_000;
const MAX_SUBJECT_CHARACTERS = 1_200;
const MAX_NAME_CHARACTERS = 300;
/**
 * ADR-0118 §12: the shared custom field values of a parent share what the subject, the contact and the company leave of a section: each line cuts its label and
 * its text, and the lines stop (saying how many were left out) before the list passes `MAX_FIELDS_CHARACTERS`.
 */
const MAX_FIELDS_CHARACTERS = 800;
const MAX_FIELD_LABEL_CHARACTERS = 80;
const MAX_FIELD_TEXT_CHARACTERS = 200;
/** ADR-0070 §2: the files of a mirrored message are listed by name, each cut to this length, at most `MAX_LISTED_FILES` of them. */
const MAX_FILE_NAME_CHARACTERS = 100;
const MAX_LISTED_FILES = 10;

/** `text` escaped and cut to at most `max` UTF-16 units of escaped text, between characters: never inside an escape or a surrogate pair. Marked with `…`. */
export const escapedCut = (text: string, max: number): string => {
  const escaped = escapeMrkdwn(text);
  if (escaped.length <= max) return escaped;
  let kept = '';
  for (const character of text) {
    const next = escapeMrkdwn(character);
    if (kept.length + next.length > max - 1) break;
    kept += next;
  }
  return `${kept}…`;
};

const quote = (text: string): string => text.split('\n').map((line) => `> ${line}`).join('\n');

/**
 * `text` escaped and quoted in at most `max` UTF-16 units, cut between characters: never inside an escape or a surrogate pair (a line break costs its new
 * quote mark). `cut` says whether something was left out.
 */
const quotedCut = (text: string, max: number): { readonly quoted: string; readonly cut: boolean } => {
  let quoted = '> ';
  for (const character of text) {
    const next = character === '\n' ? '\n> ' : escapeMrkdwn(character);
    if (quoted.length + next.length > max) return { quoted, cut: true };
    quoted += next;
  }
  return { quoted, cut: false };
};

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

  /** The parent's text. What a person wrote (subject, contact, company) is cut so that it always fits in a section block (`MAX_SECTION_CHARACTERS`). */
  parent(view: ThreadParentView): string {
    const lines = [`*${escapeMrkdwn(view.number)}*${view.audience === 'INTERNAL' ? ` · ${escapedCut(view.subject ?? this.copy.noSubject, MAX_SUBJECT_CHARACTERS)}` : ''}`];
    if (view.audience === 'INTERNAL') {
      const company = view.companyName === null ? '' : ` (${escapedCut(view.companyName, MAX_NAME_CHARACTERS)})`;
      lines.push(`${this.copy.customer}: ${escapedCut(view.contactName, MAX_NAME_CHARACTERS)}${company}`);
    }
    lines.push(`${this.copy.status}: ${view.inTriage || view.statusCategory === null ? this.copy.triage : this.category(view.statusCategory)}`);
    if (view.audience === 'INTERNAL' && view.fields !== undefined) lines.push(...this.fieldLines(view.fields, view.ticketId, view.inTriage));
    const link = this.linkTo(view.ticketId, view.inTriage);
    if (link !== undefined) lines.push(link);
    return lines.join('\n');
  }

  /** The parent with its buttons (SP-19), for an internal parent with actions only: a button names the ticket (and the team), never more. */
  parentBlocks(view: ThreadParentView): readonly SlackBlock[] | undefined {
    if (view.audience !== 'INTERNAL' || view.actions === undefined) return undefined;
    const actions: ThreadActions = view.actions;
    const ids = actions.kind === 'TICKET' ? TICKET_BUTTONS : ESCALATION_BUTTONS;
    const value = actionValueOf(actions.kind === 'TICKET' ? { ticketId: view.ticketId } : { ticketId: view.ticketId, teamId: actions.teamId });
    return [
      { type: 'section', text: { type: 'mrkdwn', text: this.parent(view) } },
      {
        type: 'actions',
        block_id: actions.kind === 'TICKET' ? 'tasuke_ticket_actions' : 'tasuke_escalation_actions',
        elements: ids.map((id) => ({ type: 'button', action_id: id, text: { type: 'plain_text', text: this.copy.buttons[id] }, value, ...(id === SlackAction.REPLY ? { style: 'primary' } : {}) })),
      },
    ];
  }

  /** ADR-0056 §4: an escalation step with the help desk's buttons; the value names the ticket and the escalation, never more. */
  replyBlocks(view: ThreadReplyView): readonly SlackBlock[] | undefined {
    if (view.kind !== 'ESCALATION' || view.actions === undefined) return undefined;
    const value = actionValueOf({ ticketId: view.actions.ticketId, escalationId: view.actions.escalationId });
    const ids = view.actions.answer ? [SlackAction.PROVIDE_ESCALATION_INFORMATION, SlackAction.ADD_ESCALATION_NOTE] : [SlackAction.ADD_ESCALATION_NOTE];
    return [
      { type: 'section', text: { type: 'mrkdwn', text: this.reply(view) } },
      {
        type: 'actions',
        block_id: 'tasuke_help_desk_escalation_actions',
        elements: ids.map((id) => ({ type: 'button', action_id: id, text: { type: 'plain_text', text: this.copy.buttons[id] }, value, ...(id === SlackAction.PROVIDE_ESCALATION_INFORMATION ? { style: 'primary' } : {}) })),
      },
    ];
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
      case 'ESCALATION': {
        // ADR-0070 §2: in the team's thread, an opening and a redirection are told as reaching this team.
        // ADR-0071 §9: a release by a person is a warning, in both threads.
        const heading =
          view.event === 'RELEASED' && view.releasedByAgent === true
            ? copy.releasedByAgent
            : view.thread === 'TEAM' && (view.event === 'OPENED' || view.event === 'REDIRECTED')
              ? copy.escalationToTeam[view.event]
              : copy.escalation[view.event];
        return view.content === undefined ? heading : this.step(heading, view.content, view.actions !== undefined);
      }
      case 'ESCALATION_NOTE':
        return this.quoted(copy.escalationNote(view.authorName === null ? null : escapeMrkdwn(view.authorName)), view.body, 0);
    }
  }

  private mirrored(view: Extract<ThreadReplyView, { kind: 'CUSTOMER_MESSAGE' | 'INTERNAL_NOTE' | 'REPLY_SENT' }>): string {
    const copy = this.copy;
    if (view.body === undefined) return view.kind === 'REPLY_SENT' ? copy.replySentExternal : copy.customerWroteExternal; // an external channel: the fact only
    const name = view.authorName === undefined || view.authorName === null ? null : escapeMrkdwn(view.authorName);
    const heading = view.kind === 'CUSTOMER_MESSAGE' ? copy.customerWrote(name) : view.kind === 'INTERNAL_NOTE' ? copy.note(name) : copy.replySent(name);
    return this.quoted(heading, view.body, view.files === undefined ? (view.attachments ?? 0) : 0) + (view.files === undefined ? '' : `\n${this.files(view.files)}`);
  }

  /**
   * ADR-0118 §12: one line per value, `• label: text`, escaped, cut and on one line; past the list's budget, how many more there are. ADR-0143 §10: a FILE field's
   * file names follow its line, one each, as a mirrored message's are (escaped, cut, linking to the ticket in the panel), while they fit the same budget.
   */
  private fieldLines(fields: readonly ThreadParentField[], ticketId: string, inTriage: boolean): string[] {
    const oneLine = (text: string): string => text.replaceAll(/[\r\n]+/g, ' ');
    const link = this.panelLinkOf(ticketId, inTriage);
    const lines: string[] = [];
    let used = 0;
    for (const [index, field] of fields.entries()) {
      const line = `• ${escapedCut(oneLine(field.label), MAX_FIELD_LABEL_CHARACTERS)}: ${escapedCut(oneLine(field.text), MAX_FIELD_TEXT_CHARACTERS)}`;
      if (used + line.length + 1 > MAX_FIELDS_CHARACTERS) {
        lines.push(this.copy.moreFields(fields.length - index));
        break;
      }
      lines.push(line);
      used += line.length + 1;
      const names = field.fileNames ?? [];
      const nameLines: string[] = [];
      for (const name of names.slice(0, MAX_LISTED_FILES)) {
        const nameLine = `    ◦ ${this.fileName(plainFileNameOf(name), link)}`;
        if (used + nameLine.length + 1 > MAX_FIELDS_CHARACTERS) break;
        nameLines.push(nameLine);
        used += nameLine.length + 1;
      }
      // The «and N more» line is counted like every other: names are given up until it fits.
      const more = (): string => `    ${this.copy.moreFiles(names.length - nameLines.length)}`;
      while (nameLines.length < names.length && nameLines.length > 0 && used + more().length + 1 > MAX_FIELDS_CHARACTERS) used -= (nameLines.pop() as string).length + 1;
      if (nameLines.length === 0 && names.length > 0 && used + more().length + 1 > MAX_FIELDS_CHARACTERS) {
        // Not even its line and «and N more» fit: leave the field out with the rest.
        lines.pop();
        lines.push(this.copy.moreFields(fields.length - index));
        break;
      }
      lines.push(...nameLines);
      if (nameLines.length < names.length) {
        const moreLine = more();
        lines.push(moreLine);
        used += moreLine.length + 1;
      }
    }
    return lines;
  }

  /** The panel page of a ticket (never a file), or `undefined` when the panel address is not known. */
  private panelLinkOf(ticketId: string, inTriage: boolean): string | undefined {
    return this.panelUrl === undefined ? undefined : `${this.panelUrl}/${inTriage ? 'triage' : 'inbox'}/${encodeURIComponent(ticketId)}`;
  }

  /** ADR-0070 §2: a file's name, escaped and cut, linking to the ticket in the panel when it is known (never to the file). */
  private fileName(name: string, link: string | undefined): string {
    const shown = escapedCut(name, MAX_FILE_NAME_CHARACTERS);
    return link === undefined ? shown : `<${link}|${shown}>`;
  }

  /** ADR-0070 §2: the names of the files, escaped and cut, each linking to the ticket in the panel (never to the file); past ten, how many more. */
  private files(files: MirroredFiles): string {
    const link = this.panelLinkOf(files.ticketId, files.inTriage);
    const lines: string[] = [this.copy.files];
    for (const name of files.names.slice(0, MAX_LISTED_FILES)) lines.push(`• ${this.fileName(name, link)}`);
    if (files.names.length > MAX_LISTED_FILES) lines.push(this.copy.moreFiles(files.names.length - MAX_LISTED_FILES));
    return lines.join('\n');
  }

  /** A heading and what a person wrote, quoted and escaped; cut in characters (code points), never inside a surrogate pair: an emoji is kept whole or left out. */
  private quoted(heading: string, body: string, attachments: number): string {
    const copy = this.copy;
    const characters = Array.from(body);
    const cut = characters.length > MAX_MIRRORED_CHARACTERS;
    const lines = [heading, quote(escapeMrkdwn(cut ? characters.slice(0, MAX_MIRRORED_CHARACTERS).join('') : body))];
    if (cut) lines.push(copy.cut);
    if (attachments > 0) lines.push(copy.attachments(attachments));
    return lines.join('\n');
  }

  /**
   * ADR-0070 §2, §3: a step of an escalation with its text, quoted and escaped under the step's line (the reason and the summary under their labels). A text
   * that is cut ends with the mark and the link to the ticket. A step with buttons goes in one section block: its whole text fits in
   * `MAX_SECTION_CHARACTERS` (the budget is what the line, the labels, the mark and the link leave); a step without buttons cuts each text at
   * `MAX_MIRRORED_CHARACTERS` characters, as a mirrored message.
   */
  private step(heading: string, content: EscalationStepContent, inSection: boolean): string {
    const copy = this.copy;
    const text = content.text;
    const parts =
      text.kind === 'TEXT'
        ? [{ label: undefined, text: text.text }]
        : [
            { label: copy.stepReason, text: text.reason },
            { label: copy.stepSummary, text: text.summary },
            ...(text.redirectReason === undefined ? [] : [{ label: copy.stepRedirectReason, text: text.redirectReason }]),
          ];
    const link = this.linkTo(content.ticketId, false);
    const mark = link === undefined ? copy.cut : `${copy.cut} ${link}`;
    const lines = [heading];
    let cut = false;
    let left = MAX_SECTION_CHARACTERS - heading.length - (mark.length + 1);
    for (const part of parts) {
      if (cut) break;
      if (!inSection) {
        const characters = Array.from(part.text);
        cut = characters.length > MAX_MIRRORED_CHARACTERS;
        if (part.label !== undefined) lines.push(part.label);
        lines.push(quote(escapeMrkdwn(cut ? characters.slice(0, MAX_MIRRORED_CHARACTERS).join('') : part.text)));
        continue;
      }
      const labelCost = part.label === undefined ? 0 : part.label.length + 1;
      const room = left - labelCost - 1;
      if (room <= 2) {
        cut = true;
        break;
      }
      const quoted = quotedCut(part.text, room);
      if (part.label !== undefined) lines.push(part.label);
      lines.push(quoted.quoted);
      left -= labelCost + 1 + quoted.quoted.length;
      cut = quoted.cut;
    }
    if (cut) lines.push(mark);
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
