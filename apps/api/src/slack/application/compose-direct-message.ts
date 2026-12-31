import { directMessageCopyOf } from './direct-message-copy.js';
import type { DirectMessageLocale } from './direct-message-copy.js';
import type { DirectMessageNotice } from './ports/notice-for-direct-message.js';
import type { SlackBlock, TicketDigest } from './ports/slack-threads.js';

/** What a person chose or wrote is cut short: a notice is for deciding what to open, the ticket is in the panel. */
const MAX_SUBJECT_CHARACTERS = 80;
const MAX_NAME_CHARACTERS = 60;
const MAX_RULE_TEXT_CHARACTERS = 300;

/** The ticket's facts a direct message may carry (ADR-0140 §4): never more than these, whatever the digest holds. */
export type DirectMessageTicket = Pick<TicketDigest, 'number' | 'productName' | 'subject' | 'excerptAsSubject' | 'contactName' | 'companyName'>;

export interface DirectMessageInput {
  readonly notice: DirectMessageNotice;
  /** `undefined` for a notice without a ticket. */
  readonly ticket: DirectMessageTicket | undefined;
  readonly locale: DirectMessageLocale;
  /** `PUBLIC_URL`: the panel. Without it there is no link. */
  readonly panelUrl: string | undefined;
}

export interface ComposedDirectMessage {
  /** The notification's fallback text: the kind's words only. */
  readonly text: string;
  readonly blocks: readonly SlackBlock[];
}

const escapeMrkdwn = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escapedCut = (text: string, max: number): string => escapeMrkdwn([...text].length <= max ? text : `${[...text].slice(0, max - 1).join('')}…`);
const pad = (value: number): string => String(value).padStart(2, '0');
/** Slack's date formatting: each reader sees it in their own time zone; the fallback is UTC, as the Home's. */
const dateTimeOf = (at: Date): string =>
  `<!date^${Math.floor(at.getTime() / 1000)}^{date_short_pretty} {time}|${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC>`;
const section = (text: string): SlackBlock => ({ type: 'section', text: { type: 'mrkdwn', text } });
const context = (text: string): SlackBlock => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] });

/**
 * ADR-0140 §4, S6: a notice as a direct message, like a row of the Slack Home (ADR-0074 §6) and in the agent's language. The kind has the words of the panel's bell. A
 * notice of a ticket adds its number, subject (already with the customer's exact e-mail replaced, ADR-0070 §6), contact, company and product, and the link to the ticket
 * in the panel; an SLA notice the clock and its due time; an automation notice its rule's name and text; the one of a maintenance or of a draft, the link to its bulletin, and the one of a request about personal data, the link to it. It writes the
 * facts it is given and nothing else: never a message text, an internal note, an escalation step, a custom field value, nor the customer's e-mail or phone (golden rules 2
 * and 7). Pure: no I/O.
 */
export function composeDirectMessage(input: DirectMessageInput): ComposedDirectMessage {
  const { notice, ticket, locale, panelUrl } = input;
  const copy = directMessageCopyOf(locale);
  const number = notice.ticketNumber ?? ticket?.number ?? '';
  const headline = headlineOf(notice, ticket, number, locale);
  const blocks: SlackBlock[] = [section(`*${escapeMrkdwn(headline)}*`)];
  if (notice.ticketId !== null) {
    const line = [`*${escapeMrkdwn(number)}*`, ticket?.productName == null ? undefined : escapedCut(ticket.productName, MAX_NAME_CHARACTERS), escapedCut((ticket?.excerptAsSubject === true ? null : ticket?.subject) ?? copy.noSubject, MAX_SUBJECT_CHARACTERS)];
    const who = ticket?.contactName == null ? undefined : `${escapedCut(ticket.contactName, MAX_NAME_CHARACTERS)}${ticket.companyName == null ? '' : ` (${escapedCut(ticket.companyName, MAX_NAME_CHARACTERS)})`}`;
    blocks.push(section([line.filter((part) => part !== undefined).join(' · '), who].filter((part) => part !== undefined).join('\n')));
    if (notice.slaClock !== null) {
      const clock = `${copy.clock}: ${escapeMrkdwn(copy.clocks[notice.slaClock] ?? notice.slaClock)}`;
      blocks.push(context(notice.slaDueAt === null ? clock : `${clock} · ${copy.due} ${dateTimeOf(notice.slaDueAt)}`));
    }
    if (notice.automation !== null) blocks.push(section(`*${escapedCut(notice.automation.ruleName, MAX_NAME_CHARACTERS)}*\n${escapedCut(notice.automation.text, MAX_RULE_TEXT_CHARACTERS)}`));
  }
  const path = pathOf(notice);
  if (panelUrl !== undefined && path !== undefined) {
    blocks.push({ type: 'actions', elements: [{ type: 'button', action_id: 'tasuke_direct_message_open', text: { type: 'plain_text', text: copy.open }, url: `${panelUrl}${path}` }] });
  }
  return { text: escapeMrkdwn(headline), blocks };
}

/** Where the panel shows what the notice is about; a notice about the agent has nothing to open. */
function pathOf({ ticketId, productId, maintenance, incident, personalData }: DirectMessageNotice): string | undefined {
  const bulletin = maintenance ?? incident;
  if (bulletin !== null) return `/shirase/bulletins/${encodeURIComponent(bulletin.bulletinId)}`;
  if (personalData !== null) return `/platform/privacy/${encodeURIComponent(personalData.requestId)}`;
  return ticketId === null ? undefined : inProduct(`/inbox/${encodeURIComponent(ticketId)}`, productId);
}

/** The panel opens the ticket in its own product (like the Home's rows), not the one the agent had in use. */
const inProduct = (path: string, productId: string | null): string => (productId === null ? path : `${path}?product=${encodeURIComponent(productId)}`);

function headlineOf(notice: DirectMessageNotice, ticket: DirectMessageTicket | undefined, number: string, locale: DirectMessageLocale): string {
  const copy = directMessageCopyOf(locale);
  if (notice.maintenance !== null) return copy.maintenance[notice.maintenance.moment];
  if (notice.kind === 'SUBSCRIPTION_TICKET' && notice.subscription?.current === true) {
    const name = notice.subscription.target === 'CONTACT' ? ticket?.contactName : ticket?.companyName;
    if (name !== null && name !== undefined) return copy.subscription[notice.subscription.reason](cutPlain(name));
  }
  return (copy.kinds[notice.kind] ?? copy.other)(number);
}

const cutPlain = (text: string): string => ([...text].length <= MAX_NAME_CHARACTERS ? text : `${[...text].slice(0, MAX_NAME_CHARACTERS - 1).join('')}…`);
