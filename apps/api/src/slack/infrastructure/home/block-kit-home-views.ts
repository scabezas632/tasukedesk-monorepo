import type { SlackBlock } from '../../application/ports/slack-threads.js';
import type { HomeContent, HomeEscalationRow, HomePendingUnassigned, HomeSection, HomeSlaBadge, HomeTicketFacts, HomeTicketRow, SlackHomeView, SlackHomeViews } from '../../application/ports/slack-home.js';
import { homeActionValueOf, SlackHomeAction } from '../inbound/slack-actions.js';
import type { HomeActionValue } from '../inbound/slack-actions.js';
import type { SlackLocale } from '../slack.config.js';
import { escapedCut, escapeMrkdwn } from '../threads/mrkdwn-thread-composer.js';
import { slackHomeCopyOf } from './home-copy.js';
import type { SlackHomeCopy } from './home-copy.js';

/** ADR-0074 §2: at most five rows a section; the caller reads one more to know whether there are others. */
export const HOME_SECTION_ROWS = 5;
/** What people wrote is cut short in a row: the Home is for deciding what to do now, the ticket is in the panel. */
const MAX_SUBJECT_CHARACTERS = 80;
const MAX_NAME_CHARACTERS = 60;
/** The open categories of «Mis tickets», as the panel's address writes them. */
const OPEN_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] as const;

/** A plain-text title cut to its characters (a product name an admin chose: a header has no mrkdwn to escape). */
const cut = (text: string, max: number): string => ([...text].length <= max ? text : `${[...text].slice(0, max - 1).join('')}…`);

const pad = (value: number): string => String(value).padStart(2, '0');
const unixOf = (at: Date): number => Math.floor(at.getTime() / 1000);
/** Slack's date formatting (`<!date^unix^format|fallback>`): each viewer reads it in their own time zone; the fallback is UTC (user decision 2026-10-20). */
const timeOf = (at: Date): string => `<!date^${unixOf(at)}^{time}|${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC>`;
const dateTimeOf = (at: Date): string =>
  `<!date^${unixOf(at)}^{date_short_pretty} {time}|${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC>`;

const context = (text: string): SlackBlock => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] });
const section = (text: string): SlackBlock => ({ type: 'section', text: { type: 'mrkdwn', text } });
const header = (text: string): SlackBlock => ({ type: 'header', text: { type: 'plain_text', text } });
/** A row: one section block, its action (if any) as the block's own accessory, so a button costs no block of Slack's 100. */
const rowBlock = (text: string, accessory: SlackBlock | undefined): SlackBlock => (accessory === undefined ? section(text) : { ...section(text), accessory });
const DIVIDER: SlackBlock = { type: 'divider' };
/**
 * ADR-0074 §2: a panel address that belongs to one product names it (`product=<id>`), so the panel opens it in that product instead of the one the agent had in
 * use; an address that spans several products names none.
 */
const inProduct = (path: string, productId: string | null): string =>
  productId === null ? path : `${path}${path.includes('?') ? '&' : '?'}product=${encodeURIComponent(productId)}`;

/**
 * `SlackHomeViews` in Block Kit (ADR-0074 §1, §2, §4, §6): a header with when it was read and a Refresh button, one block a row, a closing link to the panel.
 * It writes what the content holds and nothing else: who may read what was decided when it was read. Every text a person wrote (subject, names) is escaped and
 * cut, so it cannot mention a channel or forge a link. With every section full it stays well under Slack's 100 blocks.
 */
export class BlockKitHomeViews implements SlackHomeViews {
  private readonly copy: SlackHomeCopy;

  constructor(
    locale: SlackLocale,
    /** `PUBLIC_URL`: the panel. Without it nothing links anywhere and the footer says so. */
    private readonly panelUrl: string | undefined,
  ) {
    this.copy = slackHomeCopyOf(locale);
  }

  home(content: HomeContent, notice?: string): SlackHomeView {
    // The panel has no address for «at risk» or for a sync role yet: sections 1 and 3 open the closest view, my open tickets (ADR-0074 §2).
    const openFilters = `sort=triage&${OPEN_CATEGORIES.map((category) => `status=${category}`).join('&')}`;
    const myOpenTickets = this.url(`/assigned?${openFilters}`);
    const openInbox = `/inbox?${openFilters}`;
    const unassigned = this.pendingUnassignedLine(content.pendingUnassigned);
    const sections = [
      this.section(this.copy.sections.slaAtRisk, content.slaAtRisk, (row) => rowBlock(this.ticketRow(row), undefined), myOpenTickets),
      this.section(
        this.copy.sections.myTickets,
        content.myTickets,
        (row) => rowBlock(this.ticketRow(row), row.linkable ? this.button(SlackHomeAction.LINK_TICKET, this.copy.link, { ticketId: row.ticket.ticketId }) : undefined),
        myOpenTickets,
      ),
      this.section(this.copy.sections.pendingCommunication, content.pendingCommunication, (row) => rowBlock(this.ticketRow(row), undefined), myOpenTickets, unassigned),
      this.section(
        this.copy.sections.myEscalations,
        content.myEscalations,
        // «+N tickets»: there is a ticket besides the one it was opened with, which is never unlinked (ADR-0066 §5).
        (row) => rowBlock(this.escalationRow(row, 'HELP_DESK'), row.linkedTickets > 1 ? this.button(SlackHomeAction.UNLINK_TICKET, this.copy.unlink, { escalationId: row.escalationId }) : undefined),
        this.url('/my-escalations?scope=assigned'),
      ),
      this.section(
        this.copy.sections.teamEscalations,
        content.teamEscalations,
        (row) => rowBlock(this.escalationRow(row, 'TEAM'), row.takeable ? this.button(SlackHomeAction.TAKE_ESCALATION, this.copy.take, { escalationId: row.escalationId }) : undefined),
        this.url(inProduct(content.teamIds.length === 1 ? `/escalations?teamId=${encodeURIComponent(content.teamIds[0] ?? '')}` : '/escalations', content.teamProductId)),
      ),
      // ADR-0121 §7: a viewer's products, read only: no button, the product's inbox with the same open categories.
      ...content.productTickets.map((read) =>
        this.section(this.copy.productTickets(read.productName === null ? null : cut(read.productName, MAX_NAME_CHARACTERS)), read.section, (row) => rowBlock(this.ticketRow(row), undefined), this.url(inProduct(openInbox, read.productId))),
      ),
    ].flat();
    const body = sections.length === 0 ? [section(this.copy.empty)] : sections;
    // ADR-0074 §3: what came of the agent's last action, first; our own words, never what a person wrote.
    const said = notice === undefined ? [] : [section(`:information_source: ${notice}`)];
    return { type: 'home', blocks: [...said, ...this.top(content.at), ...body, this.footer()] };
  }

  unmapped(): SlackHomeView {
    const signIn = this.url('/login');
    const lines = [`*${this.copy.unmapped}*`, this.copy.unmappedHelp, ...(signIn === undefined ? [] : [`<${signIn}|${this.copy.signIn}>`])];
    return { type: 'home', blocks: [section(lines.join('\n'))] };
  }

  private top(at: Date): SlackBlock[] {
    return [
      context(`${this.copy.updatedAt} ${timeOf(at)}`),
      {
        type: 'actions',
        block_id: 'tasuke_home_header',
        elements: [{ type: 'button', action_id: SlackHomeAction.REFRESH, text: { type: 'plain_text', text: this.copy.refresh }, value: homeActionValueOf({}) }],
      },
    ];
  }

  /**
   * A section's blocks: its title, at most five rows and, when there are others, a link to the whole list, then its `closing` line if it has one; nothing for an
   * unreadable section, nor for an empty one without a closing line.
   */
  private section<R>(title: string, read: HomeSection<R>, row: (row: R) => SlackBlock, more: string | undefined, closing?: SlackBlock): SlackBlock[] {
    const last = closing === undefined ? [] : [closing];
    if (read.kind === 'HIDDEN' || (read.kind === 'ROWS' && read.rows.length === 0 && closing === undefined)) return [];
    const heading = header(title);
    if (read.kind === 'FAILED') return [heading, context(this.copy.failed), ...last, DIVIDER];
    const shown = read.rows.slice(0, HOME_SECTION_ROWS).map((item) => row(item));
    const others = read.more || read.rows.length > HOME_SECTION_ROWS;
    return [heading, ...shown, ...(others ? [context(more === undefined ? this.copy.more : `<${more}|${this.copy.more}>`)] : []), ...last, DIVIDER];
  }

  /**
   * ADR-0074 §1, §2: below section 3, how many tickets of my help desk are pending communication with nobody assigned, linking to the panel's queue nobody has taken
   * (of the team, when there is one); only when there are some.
   */
  private pendingUnassignedLine(counted: HomePendingUnassigned | null): SlackBlock | undefined {
    if (counted === null || counted.count === 0) return undefined;
    const text = this.copy.pendingUnassigned(`${counted.count}${counted.capped ? '+' : ''}`, counted.count === 1 && !counted.capped);
    const url = this.url(inProduct(counted.teamIds.length === 1 ? `/unassigned?team=${encodeURIComponent(counted.teamIds[0] ?? '')}` : '/unassigned', counted.productId));
    return context(url === undefined ? text : `<${url}|${text}>`);
  }

  /** A button of a row: its value names ids only (the use case decides with the mapped actor). */
  private button(action: SlackHomeAction, text: string, value: HomeActionValue): SlackBlock {
    return { type: 'button', action_id: action, text: { type: 'plain_text', text }, value: homeActionValueOf(value) };
  }

  private ticketRow(row: HomeTicketRow): string {
    const facts = row.ticket;
    const second = [this.contactOf(facts), this.slaOf(row.sla), this.link(inProduct(`/inbox/${encodeURIComponent(facts.ticketId)}`, row.productId))];
    return [this.ticketLine(facts), second.filter((part) => part !== undefined).join(' · ')].filter((line) => line !== '').join('\n');
  }

  private escalationRow(row: HomeEscalationRow, side: 'HELP_DESK' | 'TEAM'): string {
    const copy = this.copy;
    const path =
      side === 'TEAM' || row.ticket === null
        ? inProduct(`/escalations/${encodeURIComponent(row.escalationId)}`, row.productId)
        : `${inProduct(`/inbox/${encodeURIComponent(row.ticket.ticketId)}`, row.productId)}#escalations`;
    const facts = [
      row.teamName === null ? copy.unknownTeam : escapedCut(row.teamName, MAX_NAME_CHARACTERS),
      copy.level(row.level),
      copy.state[row.state] ?? row.state,
      this.slaOf(row.sla),
      row.linkedTickets > 1 ? copy.linked(row.linkedTickets - 1) : undefined,
      row.yours ? `*${copy.yours}*` : undefined,
      this.link(path),
    ];
    const first = row.ticket === null ? undefined : this.ticketLine(row.ticket);
    return [first, facts.filter((part) => part !== undefined).join(' · ')].filter((line) => line !== undefined).join('\n');
  }

  private ticketLine(facts: HomeTicketFacts): string {
    const parts = [
      `*${escapeMrkdwn(facts.number)}*`,
      facts.productName === null ? undefined : escapedCut(facts.productName, MAX_NAME_CHARACTERS),
      escapedCut(facts.subject ?? this.copy.noSubject, MAX_SUBJECT_CHARACTERS),
    ];
    return parts.filter((part) => part !== undefined).join(' · ');
  }

  private contactOf(facts: HomeTicketFacts): string | undefined {
    if (facts.contactName === null) return undefined;
    const company = facts.companyName === null ? '' : ` (${escapedCut(facts.companyName, MAX_NAME_CHARACTERS)})`;
    return `${escapedCut(facts.contactName, MAX_NAME_CHARACTERS)}${company}`;
  }

  private slaOf(badge: HomeSlaBadge | null): string | undefined {
    if (badge === null) return undefined;
    const words = this.copy.sla[badge.tone];
    return (badge.tone === 'AT_RISK' || badge.tone === 'ON_TIME') && badge.dueAt !== null ? `${words} ${dateTimeOf(badge.dueAt)}` : words;
  }

  private footer(): SlackBlock {
    const home = this.url('/');
    return context(home === undefined ? this.copy.noPanel : `<${home}|${this.copy.openPanel}>`);
  }

  private link(path: string): string | undefined {
    const url = this.url(path);
    return url === undefined ? undefined : `<${url}|${this.copy.openRow}>`;
  }

  private url(path: string): string | undefined {
    return this.panelUrl === undefined ? undefined : `${this.panelUrl}${path}`;
  }
}
