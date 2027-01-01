import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import type { FileAttachment, FileHead, FileTail, FileTicket } from './data-file-model.js';
import { WORDS, type DataFileWords } from './data-file-words.js';

const STYLE = `
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; line-height: 1.5; color: #1f2937; background: #fff; max-width: 48rem; margin: 0 auto; padding: 1.5rem 1rem; overflow-wrap: anywhere; }
  h1 { font-size: 1.5rem; margin: 0 0 .25rem; }
  h2 { font-size: 1.2rem; margin: 2rem 0 .75rem; padding-top: 1.25rem; border-top: 2px solid #d1d5db; }
  h3 { font-size: 1.05rem; margin: 1.5rem 0 .5rem; }
  h4 { font-size: 1rem; margin: 1rem 0 .25rem; }
  dl { display: grid; grid-template-columns: minmax(7rem, max-content) 1fr; gap: .15rem 1rem; margin: .5rem 0; }
  dt { font-weight: 600; }
  dd { margin: 0; }
  ul { padding-left: 1.25rem; }
  article { margin: .75rem 0; padding: .5rem .75rem; border: 1px solid #d1d5db; border-radius: .5rem; }
  .meta { color: #4b5563; font-size: .9rem; margin: 0; }
  .text { white-space: pre-wrap; margin: .35rem 0; }
  @media (max-width: 30rem) { dl { display: block; } dd { margin-bottom: .35rem; } }
  @media print { body { max-width: none; padding: 0; } h2, h3, h4 { break-after: avoid; } a { color: inherit; } }
`;

const POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** Every piece of the page takes texts and escapes them: only these functions write a tag. */
const tag = (name: string, text: string, kind = ''): string => `<${name}${kind === '' ? '' : ` class="${kind}"`}>${escapeHtml(text)}</${name}>`;
const line = (text: string): string => tag('p', text);

function list(rows: ReadonlyArray<readonly [string, string | null]>): string {
  const told = rows.filter((row): row is readonly [string, string] => row[1] !== null && row[1] !== '');
  return told.length === 0 ? '' : `<dl>${told.map(([term, value]) => tag('dt', term) + tag('dd', value)).join('')}</dl>`;
}

const section = (title: string, parts: readonly string[], empty: string): string => `${tag('h2', title)}\n${parts.length === 0 ? line(empty) : parts.join('\n')}\n`;
const card = (...parts: string[]): string => `<article>${parts.join('')}</article>`;

export function pageOf({ language, timeZone }: Pick<FileHead, 'language' | 'timeZone'>): DataPage {
  const words = WORDS[language];
  const locale = language === 'es' ? 'es' : 'en-US';
  const moment = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone });
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' });
  return new DataPage(words, (iso) => (iso === null ? null : moment.format(new Date(iso))), (date) => day.format(new Date(date)));
}

export class DataPage {
  constructor(
    private readonly words: DataFileWords,
    private readonly when: (iso: string | null) => string | null,
    private readonly dayOf: (date: string) => string,
  ) {}

  start(head: FileHead): string {
    const { words } = this;
    const contacts = head.contacts.map((contact) =>
      card(
        list([
          [words.name, contact.name],
          [words.email, contact.email],
          [words.company, contact.companyName],
          ...contact.identities.map((identity) => [`${words.identity} ${identity.productName ?? words.unknownProduct}`, identity.externalUserId] as const),
        ]),
      ),
    );
    return `<!DOCTYPE html>
<html lang="${head.language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(words.title)}</title>
<style>${STYLE}</style>
</head>
<body>
${tag('h1', words.title)}
${line(head.organization)}
${list([
  [words.requestNumber, head.requestNumber],
  [words.preparedAt, this.when(head.preparedAt)],
  [words.addresses, head.addresses.join(', ')],
])}
${line(`${words.timeZone} ${head.timeZone}.`)}
${section(words.contacts, contacts, words.noContacts)}`;
  }

  ticket(ticket: FileTicket): string {
    const { words } = this;
    const { context } = ticket;
    const messages = ticket.messages.map((message) =>
      card(
        tag('p', `${{ PERSON: words.you, OTHER_PERSON: words.otherPerson, SUPPORT: words.support }[message.author]} · ${this.when(message.writtenAt)}`, 'meta'),
        tag('div', message.text, 'text'),
        this.files(message.files),
      ),
    );
    return [
      tag('h3', `${words.ticket} ${ticket.number}`),
      list([
        [words.subject, ticket.subject],
        [words.product, ticket.productName],
        [words.topic, ticket.topicName],
        [words.openedAt, this.when(ticket.openedAt)],
        [words.solvedAt, this.when(ticket.solvedAt)],
        [words.pageUrl, context?.pageUrl ?? null],
        [words.pageTitle, context?.pageTitle ?? null],
        [words.browser, context?.browser ?? null],
        [words.system, context?.system ?? null],
        [words.screen, context?.screen ?? null],
        [words.pageLanguage, context?.language ?? null],
      ]),
      ...ticket.fields.map((field) => tag('h4', field.label) + (field.text === '' ? '' : tag('div', field.text, 'text')) + this.files(field.files)),
      ...(messages.length === 0 ? [line(words.noMessages)] : messages),
      '',
    ].join('\n');
  }

  /** The heading of the tickets, which come one at a time after it; `none` says there were none. */
  heading(of: FileTicket['of']): string {
    return `${tag('h2', of === 'OPENED' ? this.words.opened : this.words.takenPart)}\n`;
  }

  none(of: FileTicket['of']): string {
    return `${line(of === 'OPENED' ? this.words.noOpened : this.words.noTakenPart)}\n`;
  }

  end(tail: FileTail): string {
    const { words } = this;
    const surveys = tail.surveys.map((survey) =>
      card(
        list([
          [words.ticket, survey.ticketNumber],
          [words.sentAt, this.when(survey.sentAt)],
          [words.answeredAt, this.when(survey.answeredAt) ?? words.notAnswered],
          [words.rating, survey.rating],
          [words.reasons, survey.reasons.join(', ')],
          [words.comment, survey.comment],
        ]),
      ),
    );
    const incidents = tail.incidents.map((incident) => card(line(incident.title ?? words.incident), tag('p', this.when(incident.at)!, 'meta')));
    const internal = [
      line(tail.internalTexts.notIncluded === 0 ? words.nothingWithheld : words.withheld(tail.internalTexts.notIncluded)),
      ...(tail.internalTexts.extract === null ? [] : [tag('h3', words.extract), tag('div', tail.internalTexts.extract, 'text')]),
    ];
    const external = tail.externalServices.map(({ destination, tickets }) => tag('li', `${{ SLACK: 'Slack', LINEAR: 'Linear', GMAIL: 'Gmail' }[destination]}: ${words.tickets(tickets)}`));
    return [
      section(words.surveys, surveys, words.noSurveys),
      section(words.learning, this.learning(tail.learning), words.noLearning),
      section(words.incidents, incidents, words.noIncidents),
      section(words.internal, internal, words.nothingWithheld),
      section(words.external, [external.length === 0 ? line(words.noExternal) : `<ul>${external.join('')}</ul>`, line(words.externalNote)], words.noExternal),
      section(words.retention, [line(words.files(tail.retention.filesKeptDays)), line(words.rest)], words.rest),
      '</body>\n</html>\n',
    ].join('');
  }

  private learning({ readings, exams, progress, certificates }: FileTail['learning']): string[] {
    const { words } = this;
    const part = (title: string, items: string[]): string[] => (items.length === 0 ? [] : [`${tag('h3', title)}<ul>${items.map((item) => tag('li', item)).join('')}</ul>`]);
    const said = (...parts: Array<string | null>): string => parts.filter((one) => one !== null).join(' · ');
    const time = (at: Date): string | null => this.when(at.toISOString());
    return [
      ...part(words.readings, readings.map((read) => said(read.title ?? words.removed, time(read.readAt), read.helped === null ? null : read.helped ? words.helped : words.didNotHelp))),
      ...part(words.exams, exams.map((exam) => said(exam.title ?? words.removed, time(exam.answeredAt), words.score(exam.right, exam.total), exam.passed ? words.passed : words.failed))),
      ...part(words.progress, progress.map((step) => said(words[step.kind], step.title ?? words.removed, time(step.at)))),
      ...part(words.certificates, certificates.map((one) => said(one.title, one.academyName, one.name, this.dayOf(one.earnedOn), one.annulled ? words.annulled : null))),
    ];
  }

  private files(files: readonly FileAttachment[]): string {
    if (files.length === 0) return '';
    const { words } = this;
    const why = { INCLUDED: '', EXPIRED: words.expired, UNAVAILABLE: words.unavailable, MISSING: words.missing };
    const items = files.map((file) => {
      const name = file.name ?? words.file;
      if (file.path === null) return tag('li', `${name}. ${why[file.state]}`);
      return `<li><a href="${escapeHtml(file.path.split('/').map(encodeURIComponent).join('/'))}">${escapeHtml(name)}</a></li>`;
    });
    return `<ul>${items.join('')}</ul>`;
  }
}
