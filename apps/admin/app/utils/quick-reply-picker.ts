import type { CannedResponseScope, OfferedCannedResponse } from '@tasuke/sdk';

/**
 * The quick reply picker of a composer (ADR-0080 §6): which replies the API offers for one ticket or escalation and composer, how `/` and a shortcut typed in the text open it,
 * and where the rendered text goes. The API decides what is offered (scope, product, usage per composer) and in which order (topic of the ticket first); the panel only asks.
 */

/** Where a reply is inserted: the customer reply and the internal note of a ticket, or the note of an escalation (ADR-0080 §9). */
export type QuickReplyTarget =
  | { readonly composer: 'CUSTOMER_REPLY' | 'INTERNAL_NOTE'; readonly ticketId: string }
  | { readonly composer: 'ESCALATION_NOTE'; readonly escalationId: string };

/** What the agent narrowed the list to; an empty value is no filter. */
export interface QuickReplyFilter {
  readonly query: string;
  readonly scope: '' | CannedResponseScope;
  readonly teamId: string;
}

const targetParams = (target: QuickReplyTarget): Record<string, string> =>
  target.composer === 'ESCALATION_NOTE' ? { composer: target.composer, escalationId: target.escalationId } : { composer: target.composer, ticketId: target.ticketId };

/** `GET /api/canned-responses`: the replies offered in that composer. A search text is not personal data (titles, shortcuts and texts of the product), so it may travel in the address. */
export function offeredUrl(target: QuickReplyTarget, filter: QuickReplyFilter): string {
  const params = new URLSearchParams(targetParams(target));
  const query = filter.query.trim();
  if (query !== '') params.set('q', query);
  if (filter.scope !== '') params.set('scope', filter.scope);
  if (filter.teamId !== '') params.set('teamId', filter.teamId);
  return `/api/canned-responses?${params.toString()}`;
}

/** `POST /api/canned-responses/:id/render`, for the same target: the API resolves the fields and copies the files as pending uploads of the ticket. */
export const renderUrl = (id: string): string => `/api/canned-responses/${encodeURIComponent(id)}/render`;
export const renderBody = (target: QuickReplyTarget): Record<string, string> => targetParams(target);

/** A `/shortcut` being typed: where it starts (the slash), where its word ends, and what follows the slash. */
export interface ShortcutToken {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

const SHORTCUT_CHAR = /[a-z0-9-]/;
const TYPED_SHORTCUT = /(?:^|\s)\/([a-z0-9-]{0,30})$/;

/**
 * The shortcut the caret is in, when `/` starts a word (at the start of the text or after a space or a line break) and only shortcut characters (lowercase letters, digits and
 * hyphens, ADR-0080 §6) follow it. A slash inside a word (`y/o`, an address) never opens the picker.
 */
export function shortcutAt(text: string, caret: number): ShortcutToken | undefined {
  const match = TYPED_SHORTCUT.exec(text.slice(0, caret));
  if (match === null) return undefined;
  const query = match[1] ?? '';
  let end = caret;
  while (end < text.length && SHORTCUT_CHAR.test(text.charAt(end))) end += 1;
  return { start: caret - query.length - 1, end, query };
}

/** The text with `insert` in place of what lay between `start` and `end`, and the caret right after it. */
export function insertAt(text: string, start: number, end: number, insert: string): { readonly text: string; readonly caret: number } {
  const from = Math.min(start, text.length);
  const to = Math.min(Math.max(end, from), text.length);
  return { text: text.slice(0, from) + insert + text.slice(to), caret: from + insert.length };
}

export interface PickerTeam {
  readonly id: string;
  readonly name: string;
}

/** The teams to filter by: every team whose replies were offered so far (only the agent's own teams are, ADR-0080 §6), by name. */
export function teamsOf(known: readonly PickerTeam[], items: ReadonlyArray<Pick<OfferedCannedResponse, 'teamId' | 'teamName'>>): PickerTeam[] {
  const byId = new Map(known.map((team) => [team.id, team]));
  for (const item of items) if (item.teamId !== null && item.teamName !== null && !byId.has(item.teamId)) byId.set(item.teamId, { id: item.teamId, name: item.teamName });
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
