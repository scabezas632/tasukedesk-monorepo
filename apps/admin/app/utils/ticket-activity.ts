import type { TicketActivityEntry } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { bulletinPath } from './bulletins';
import { bounceReasonKey } from './delivery';
import { browserStorage } from './inbox-layout';
import { satisfactionRatingLabel } from './satisfaction-rating';
import { fileCountText, isAttachmentIds } from './file-custom-field';
import { ticketPath } from './ticket-links';
import type { LayoutStorage } from './inbox-layout';

/** ADR-0067 §1: the views of the «Actividad» area. «Conversación» is the messages and notes, «Historial» the facts only, «Todo» both by date. */
export const ACTIVITY_VIEWS = ['conversation', 'history', 'all'] as const;
export type ActivityView = (typeof ACTIVITY_VIEWS)[number];
export const DEFAULT_ACTIVITY_VIEW: ActivityView = 'conversation';

type FactType = TicketActivityEntry['type'];

/** Every type of fact the panel tells in its own words. Typed against the SDK, so a type the API adds fails the typecheck here until it has its copy. */
const TOLD: Record<FactType, true> = {
  TICKET_OPENED: true,
  TICKET_SPLIT: true,
  TICKET_MOVED_TO_PRODUCT: true,
  TICKET_MOVED_FROM_PRODUCT: true,
  STATUS_CHANGED: true,
  TICKET_ASSIGNED: true,
  TICKET_UNASSIGNED: true,
  PRIORITY_CHANGED: true,
  SUBJECT_CHANGED: true,
  COMPANY_CHANGED: true,
  TOPIC_CHANGED: true,
  TAGS_CHANGED: true,
  CUSTOM_FIELDS_CHANGED: true,
  TICKET_DISCARDED: true,
  TICKET_RESTORED: true,
  TICKET_TRIAGED: true,
  ESCALATION_OPENED: true,
  ESCALATION_TAKEN: true,
  ESCALATION_ASSIGNED: true,
  ESCALATION_INFORMATION_REQUESTED: true,
  ESCALATION_INFORMATION_PROVIDED: true,
  ESCALATION_REDIRECTED: true,
  ESCALATION_RESOLVED: true,
  ESCALATION_RETURNED: true,
  ESCALATION_RELEASED: true,
  TICKET_LINKED: true,
  TICKET_UNLINKED: true,
  ACKNOWLEDGEMENT_SENT: true,
  ESCALATION_NOTICE_SENT: true,
  AUTOMATION_NOTICE_SENT: true,
  NOT_SUPPORT_NOTICE_SENT: true,
  SLA_AT_RISK: true,
  SLA_BREACHED: true,
  REPLY_BOUNCED: true,
  ATTACHMENTS_EXPIRED: true,
  ATTACHMENT_OBTAINED: true,
  TICKET_RELATED: true,
  TICKET_UNRELATED: true,
  BULLETIN_LINKED: true,
  BULLETIN_UNLINKED: true,
  PARTICIPANTS_CHANGED: true,
  TICKET_IMPORTED: true,
  INTERNAL_REQUEST_OPENED: true,
  INTERNAL_REQUEST_RESOLVED: true,
  INTERNAL_REQUEST_REOPENED: true,
  ORIGIN_TICKET_RESOLVED: true,
  ORIGIN_TICKET_CLOSED: true,
  ORIGIN_TICKET_DISCARDED: true,
  ORIGIN_TICKET_REOPENED: true,
  SATISFACTION_SURVEY_SENT: true,
  SATISFACTION_SURVEY_SKIPPED: true,
  SATISFACTION_RATED: true,
  WORKFLOW_VERSION_CHANGED: true,
};
export const ACTIVITY_TYPES = Object.keys(TOLD) as FactType[];
const isTold = (type: string): type is FactType => Object.hasOwn(TOLD, type);

/** What turns the ids of a fact into words: the product's directory, the customer of the ticket, the agent's products, and the translation. */
export interface ActivityContext {
  readonly lookup: Lookup;
  readonly contactId: string;
  readonly contactName: string;
  /** The name of a product the agent works in, `undefined` for any other: the directory is one product's, and a ticket leaves triage to any of them. */
  readonly productName: (id: string) => string | undefined;
  /** ADR-0085 §5: the name of a rule of the product, `undefined` for one the panel does not know (or when it has none at hand): it is then said by kind. */
  readonly automationRuleName?: (id: string) => string | undefined;
  /** ADR-0095 §5, §8: the number of a ticket a line links to, from the page's `ticketNumbers`; `undefined` for one the page does not name: said as another ticket. */
  readonly ticketNumber?: (id: string) => string | undefined;
  /** ADR-0118 §3: the label of a custom field of the ticket's product, from its catalog; `undefined` for one the panel does not know: it is then said by its key. */
  readonly customFieldLabel?: (fieldId: string) => string | undefined;
  /** ADR-0143 §4: for a `FILE` field, how to name one of its files from the agent view (messages and `fieldAttachments`); `undefined` for any other field. A file it cannot name (expired, unknown) is told by count. */
  readonly fileNamesOf?: (fieldId: string) => ((attachmentId: string) => string | undefined) | undefined;
  readonly t: (key: string, params?: Record<string, string>) => string;
}

export interface ActivityMessage {
  readonly key: string;
  readonly params: Record<string, string>;
}

export interface ActivityLink {
  /** The words of the link. */
  readonly key: string;
  readonly to: string;
}

export interface DescribedFact {
  /** The line: who, what (ADR-0067 §2). The time is the line's own `<time>`. */
  readonly summary: ActivityMessage;
  /** What the line unfolds to. */
  readonly detail: ActivityMessage;
  readonly links: readonly ActivityLink[];
  /** More lines of the same fact after the summary, when it says more than one thing (ADR-0141 §7: a change that adds and removes people tells each count). */
  readonly lines?: readonly ActivityMessage[];
}

const PREFIX = 'tickets.activity';

/** ADR-0163 §8: what the link of a field request does to a field, in the order the history says it. */
const LINK_CHANGES = ['COMPLETED', 'REPLACED', 'FILES_ADDED'] as const;

/**
 * Who acted, by name when the panel knows it: an agent of the product, the customer of the ticket, a rule of the product; anyone else by what they are
 * (an integration, ADR-0126 §3, as «Linear», the only one today). Never an id.
 */
function actorName(actor: TicketActivityEntry['actor'], context: ActivityContext): string {
  if (actor.type === 'AGENT') return context.lookup.agentName(actor.id) ?? context.t(`${PREFIX}.actor.unknownAgent`);
  if (actor.type === 'CONTACT') return actor.id === context.contactId ? context.contactName : context.t(`${PREFIX}.actor.CONTACT`);
  if (actor.type === 'AUTOMATION') {
    // ADR-0085 §5: «Automatización: <nombre de la regla>», the rule by its id.
    const name = actor.id === null ? undefined : context.automationRuleName?.(actor.id);
    return name === undefined ? context.t(`${PREFIX}.actor.AUTOMATION`) : context.t(`${PREFIX}.actor.automationRule`, { name });
  }
  return context.t(`${PREFIX}.actor.${actor.type}`);
}

/** The target of a clock in business minutes, in words, as the SLA screen writes it: «1 h 30 min», «2 h», «45 min». */
function targetOf(total: number, t: ActivityContext['t']): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return t(`${PREFIX}.target.minutes`, { minutes: String(minutes) });
  return minutes === 0 ? t(`${PREFIX}.target.hours`, { hours: String(hours) }) : t(`${PREFIX}.target.hoursMinutes`, { hours: String(hours), minutes: String(minutes) });
}

const escalationLink = (escalationId: string): ActivityLink => ({ key: `${PREFIX}.link.escalation`, to: `/escalations/${encodeURIComponent(escalationId)}` });

/** The words of one fact: its line, its detail and where it leads. A type this panel does not know yet is told as a change (`/v1` only grows, ADR-0016). */
export function describeFact(entry: TicketActivityEntry, context: ActivityContext): DescribedFact {
  const { lookup, t } = context;
  const actor = actorName(entry.actor, context);
  const agent = (id: string | null): string => (id === null ? t(`${PREFIX}.nobody`) : (lookup.agentName(id) ?? t(`${PREFIX}.actor.unknownAgent`)));
  const team = (id: string): string => lookup.teamName(id) ?? t(`${PREFIX}.unknownTeam`);
  const status = (id: string | null): string => (id === null ? '—' : (lookup.statusName(id) ?? '—'));
  const said = (type: string, detail: Record<string, string> = {}, summary: Record<string, string> = {}, links: readonly ActivityLink[] = []): DescribedFact => ({
    summary: { key: `${PREFIX}.${type}.summary`, params: { actor, ...summary } },
    detail: { key: `${PREFIX}.${type}.detail`, params: { actor, ...detail } },
    links,
  });
  if (!isTold(entry.type)) return said('unknown');
  switch (entry.type) {
    case 'TICKET_OPENED': {
      const contact = entry.contactId === context.contactId ? context.contactName : t(`${PREFIX}.actor.CONTACT`);
      const origin = entry.originKind !== null && entry.originTicketId !== null ? [{ key: `${PREFIX}.link.${entry.originKind}`, to: ticketPath(entry.originTicketId) }] : [];
      return said(entry.type, { source: t(`${PREFIX}.source.${entry.source}`), contact }, {}, origin);
    }
    case 'TICKET_SPLIT':
      return said(entry.type, {}, {}, [{ key: `${PREFIX}.link.newTicket`, to: ticketPath(entry.newTicketId) }]);
    case 'TICKET_MOVED_TO_PRODUCT':
    case 'TICKET_MOVED_FROM_PRODUCT': {
      // ADR-0095 §5, §8: «Movido a XYZ-12» / «Movido desde ABC-77»: the other ticket by the number the page names, its product by name when the agent works in it.
      const [ticketId, productId] = entry.type === 'TICKET_MOVED_TO_PRODUCT' ? [entry.toTicketId, entry.toProductId] : [entry.fromTicketId, entry.fromProductId];
      const number = context.ticketNumber?.(ticketId) ?? t(`${PREFIX}.otherTicket`);
      const product = context.productName(productId) ?? t(`${PREFIX}.otherProduct`);
      const link = entry.type === 'TICKET_MOVED_TO_PRODUCT' ? `${PREFIX}.link.newTicket` : `${PREFIX}.link.MOVE`;
      return said(entry.type, { number }, { product }, [{ key: link, to: ticketPath(ticketId) }]);
    }
    case 'STATUS_CHANGED': {
      const to = status(entry.toStatusId);
      const detail = { from: status(entry.fromStatusId), fromCategory: t(`tickets.category.${entry.fromCategory}`), to, toCategory: t(`tickets.category.${entry.toCategory}`) };
      // ADR-0110 §3: resolved after the confirmation while requests to other products were open; by how many, one in the singular.
      const open = entry.openDependencyTicketIds?.length ?? 0;
      if (open === 0) return said(entry.type, detail, { to });
      return said(open === 1 ? 'STATUS_CHANGED_OPEN_DEPENDENCIES_ONE' : 'STATUS_CHANGED_OPEN_DEPENDENCIES', { ...detail, count: String(open) }, { to });
    }
    case 'WORKFLOW_VERSION_CHANGED':
      // ADR-0142 §6: only the two version numbers; a pass is the system's, so the line names no actor.
      return said(entry.type, { from: String(entry.fromVersion), to: String(entry.toVersion) }, { from: String(entry.fromVersion), to: String(entry.toVersion) });
    case 'TICKET_ASSIGNED': {
      const to = agent(entry.toAgentId);
      return said(entry.type, { from: agent(entry.fromAgentId), to }, { to });
    }
    case 'TICKET_UNASSIGNED':
      return said(entry.type, { from: agent(entry.fromAgentId) });
    case 'PRIORITY_CHANGED': {
      const to = t(`tickets.priority.${entry.to}`);
      return said(entry.type, { from: t(`tickets.priority.${entry.from}`), to }, { to });
    }
    case 'TAGS_CHANGED': {
      // ADR-0091 §7: the history keeps the ids; each tag is told by its CURRENT name (a rename shows here too), an archived one marked, one the catalog does not know as a dash.
      const tag = (id: string): string => {
        const known = lookup.tag(id);
        if (known === undefined) return '—';
        return known.archived ? t('tags.archivedName', { name: known.name }) : known.name;
      };
      const names = (ids: readonly string[]): string => (ids.length === 0 ? t(`${PREFIX}.noTags`) : ids.map(tag).join(', '));
      return said(entry.type, { added: names(entry.addedTagIds), removed: names(entry.removedTagIds) });
    }
    case 'CUSTOM_FIELDS_CHANGED': {
      // ADR-0118 §3: each field by its label (its key when the catalog does not know it), with the value before and after: an option by the label saved with it,
      // a checkbox as yes or no, a side without a value as empty.
      const name = (change: (typeof entry.changes)[number]): string => context.customFieldLabel?.(change.fieldId) ?? change.key;
      const side = (value: { readonly value: string | number | boolean | readonly string[]; readonly label?: string | readonly string[] } | null, unknownField = false): string => {
        if (value === null) return t(`${PREFIX}.customField.empty`);
        // A saved label comes first: a FILE value never carries one, while an archived SELECT may have UUIDs for option values.
        if (value.label !== undefined) return typeof value.label === 'string' ? value.label : value.label.join(', ');
        // ADR-0143 §4: a list of attachment ids of a field nobody can name is a count, never the ids.
        if (unknownField && isAttachmentIds(value.value)) return fileCountText(value.value.length, t);
        if (typeof value.value === 'boolean') return t(`${PREFIX}.customField.${value.value ? 'yes' : 'no'}`);
        return typeof value.value === 'object' ? value.value.join(', ') : String(value.value);
      };
      // ADR-0143 §4: a FILE field tells the files added and removed by name (by count when a name is unknown), never the ids.
      const filesOf = (value: Parameters<typeof side>[0]): readonly string[] => (value !== null && Array.isArray(value.value) ? (value.value as readonly string[]) : []);
      const filesText = (ids: readonly string[], nameOf: (id: string) => string | undefined): string => {
        const names = ids.map(nameOf);
        return names.every((known): known is string => known !== undefined) ? names.join(', ') : fileCountText(ids.length, t);
      };
      const told = (change: (typeof entry.changes)[number]): string => {
        const nameOf = context.fileNamesOf?.(change.fieldId);
        if (nameOf === undefined) {
          const unknownField = context.customFieldLabel?.(change.fieldId) === undefined;
          return t(`${PREFIX}.customField.change`, { field: name(change), from: side(change.from, unknownField), to: side(change.to, unknownField) });
        }
        const [before, after] = [filesOf(change.from), filesOf(change.to)];
        const [added, removed] = [after.filter((id) => !before.includes(id)), before.filter((id) => !after.includes(id))];
        if (added.length === 0 && removed.length === 0) return t(`${PREFIX}.customField.change`, { field: name(change), from: fileCountText(before.length, t), to: fileCountText(after.length, t) });
        const lines = [
          ...(added.length === 0 ? [] : [t(`${PREFIX}.customField.fileAdded`, { actor, files: filesText(added, nameOf), field: name(change) })]),
          ...(removed.length === 0 ? [] : [t(`${PREFIX}.customField.fileRemoved`, { actor, files: filesText(removed, nameOf), field: name(change) })]),
        ];
        return lines.join('; ');
      };
      const changes = entry.changes.map(told).join('; ');
      // ADR-0145 §7: whoever has the e-mail may have used the link, so the line says where the change came from.
      if (entry.origin !== 'FIELD_REQUEST') return said(entry.type, { changes }, { fields: entry.changes.map(name).join(', ') });
      // ADR-0163 §8: the link fills an empty field, replaces what it answered, or adds files to the ones there; only a list of files can be added to.
      const doneBy = (change: (typeof entry.changes)[number]): (typeof LINK_CHANGES)[number] => {
        const [before, after] = [filesOf(change.from), filesOf(change.to)];
        if (change.from === null || (Array.isArray(change.from.value) && before.length === 0)) return 'COMPLETED';
        const ofFiles = context.fileNamesOf?.(change.fieldId) !== undefined || (change.to?.label === undefined && isAttachmentIds(after));
        return ofFiles && before.every((id) => after.includes(id)) ? 'FILES_ADDED' : 'REPLACED';
      };
      const parts = LINK_CHANGES.flatMap((kind) => {
        const fields = entry.changes.filter((change) => doneBy(change) === kind).map(name).join(', ');
        return fields === '' ? [] : [{ kind, fields }];
      });
      const [only, ...others] = parts;
      if (only !== undefined && others.length === 0) return said(`CUSTOM_FIELDS_${only.kind}`, { changes }, { fields: only.fields });
      return said('CUSTOM_FIELDS_ANSWERED', { changes }, { parts: parts.map(({ kind, fields }) => t(`${PREFIX}.customField.linkPart.${kind}`, { fields })).join(' ') });
    }
    case 'COMPANY_CHANGED': {
      const company = (id: string | null): string => (id === null ? t(`${PREFIX}.noCompany`) : (lookup.companyName(id) ?? '—'));
      return said(entry.type, { from: company(entry.fromCompanyId), to: company(entry.toCompanyId) });
    }
    case 'TOPIC_CHANGED': {
      const topic = (id: string | null): string => (id === null ? t(`${PREFIX}.noTopic`) : (lookup.topicPath(id)?.join(' › ') ?? '—'));
      const to = topic(entry.toTopicId);
      return said(entry.type, { from: topic(entry.fromTopicId), to }, { to });
    }
    case 'TICKET_DISCARDED':
      return said(entry.type, { reason: t(`tickets.discard.reason.${entry.reason}`) });
    case 'TICKET_RESTORED':
      return said(entry.type, { status: status(entry.statusId) });
    case 'TICKET_TRIAGED':
      return said(entry.type, { product: context.productName(entry.productId) ?? '—', team: team(entry.ownerTeamId), status: status(entry.statusId) });
    case 'ESCALATION_TAKEN':
      return said(entry.type, { team: team(entry.teamId), agent: agent(entry.agentId) }, { team: team(entry.teamId) }, [escalationLink(entry.escalationId)]);
    case 'ESCALATION_RELEASED': {
      // ADR-0071 §9: «X soltó la derivación que tenía Y»; the system's release (ADR-0065) keeps its words. One recorded before names nobody.
      const type = (entry.releasedBy ?? null) === null ? entry.type : 'ESCALATION_RELEASED_BY_AGENT';
      return said(type, { team: team(entry.teamId), agent: agent(entry.agentId) }, { team: team(entry.teamId) }, [escalationLink(entry.escalationId)]);
    }
    case 'ESCALATION_ASSIGNED': {
      // ADR-0071 §4: who assigned it (the actor), the one it had and the new one.
      const to = agent(entry.agentId);
      return said(entry.type, { team: team(entry.teamId), from: agent(entry.previousAgentId), to }, { team: team(entry.teamId), agent: to }, [escalationLink(entry.escalationId)]);
    }
    case 'ESCALATION_REDIRECTED':
      return said(entry.type, { from: team(entry.fromTeamId), team: team(entry.teamId) }, { team: team(entry.teamId) }, [escalationLink(entry.escalationId)]);
    case 'ESCALATION_OPENED':
    case 'ESCALATION_INFORMATION_REQUESTED':
    case 'ESCALATION_INFORMATION_PROVIDED':
    case 'ESCALATION_RESOLVED':
    case 'ESCALATION_RETURNED':
    case 'TICKET_LINKED':
    case 'TICKET_UNLINKED':
      return said(entry.type, { team: team(entry.teamId) }, { team: team(entry.teamId) }, [escalationLink(entry.escalationId)]);
    case 'SLA_AT_RISK':
    case 'SLA_BREACHED': {
      const clock = t(`${PREFIX}.clock.${entry.clock}`);
      const described = said(entry.type, { clock }, { clock });
      const targetMinutes = entry.targetMinutes ?? null; // a mark recorded before the target travelled has none: the detail omits it
      if (targetMinutes === null) return described;
      return { ...described, detail: { key: `${PREFIX}.${entry.type}.detailWithTarget`, params: { ...described.detail.params, target: targetOf(targetMinutes, t) } } };
    }
    case 'REPLY_BOUNCED': {
      const reason = bounceReasonKey(entry.reason);
      return said(entry.type, { reason: t(reason ?? 'tickets.delivery.BOUNCED') });
    }
    case 'ATTACHMENTS_EXPIRED': {
      // ADR-0072 §9: how many files the retention deleted, never their names; one file reads in the singular.
      const count = { count: String(entry.count) };
      return said(entry.count === 1 ? 'ATTACHMENTS_EXPIRED_ONE' : entry.type, count, count);
    }
    case 'ATTACHMENT_OBTAINED': {
      // ADR-0157 §6: the file by the name it had when an MCP client obtained it; the «vía {cliente}» mark is the line's own (ADR-0156 §11).
      const file = { file: entry.fileName };
      return said(entry.type, file, file);
    }
    case 'PARTICIPANTS_CHANGED': {
      // ADR-0141 §7: only how many people were added and removed, never their addresses; one line per count that is not zero, in the singular for one.
      const line = (kind: 'ADDED' | 'REMOVED', count: number): ActivityMessage => ({ key: `${PREFIX}.PARTICIPANTS_${kind}${count === 1 ? '_ONE' : ''}.summary`, params: { actor, count: String(count) } });
      const told = [...(entry.addedCount > 0 ? [line('ADDED', entry.addedCount)] : []), ...(entry.removedCount > 0 ? [line('REMOVED', entry.removedCount)] : [])];
      const [first, ...more] = told;
      if (first === undefined) return said(entry.type);
      return { ...said(entry.type), summary: first, lines: more };
    }
    case 'TICKET_RELATED':
    case 'TICKET_UNRELATED':
      // ADR-0076 §1: the fact names the other ticket by id only; the line says it and the link opens it.
      return said(entry.type, {}, {}, [{ key: `${PREFIX}.link.relatedTicket`, to: ticketPath(entry.relatedTicketId) }]);
    case 'BULLETIN_LINKED':
    case 'BULLETIN_UNLINKED':
      // ADR-0173 §5: the same for the bulletin.
      return said(entry.type, {}, {}, [{ key: `${PREFIX}.link.bulletin`, to: bulletinPath(entry.bulletinId) }]);
    case 'TICKET_IMPORTED': {
      // ADR-0078 §2: «Importado desde Zendesk #12345»: the help desk by its name, the number it had there.
      const imported = { system: t(`tickets.imported.system.${entry.importedFrom}`), number: entry.externalNumber };
      return said(entry.type, imported, imported);
    }
    case 'INTERNAL_REQUEST_OPENED':
    case 'INTERNAL_REQUEST_RESOLVED':
    case 'INTERNAL_REQUEST_REOPENED': {
      // ADR-0110: the product the request went to, by its name when the agent works in it; the link opens the request, which says what the agent may see of it.
      const product = { product: context.productName(entry.dependentProductId) ?? t(`${PREFIX}.otherProduct`) };
      return said(entry.type, product, product, [{ key: `${PREFIX}.link.internalRequest`, to: ticketPath(entry.dependentTicketId) }]);
    }
    case 'ORIGIN_TICKET_RESOLVED':
    case 'ORIGIN_TICKET_CLOSED':
    case 'ORIGIN_TICKET_DISCARDED':
    case 'ORIGIN_TICKET_REOPENED': {
      // ADR-0154 §2: the origin ticket by the number the page names; the fact carries ids only. A number the page does not name is left out, never an id. No link: the agent may not read the origin ticket.
      const number = context.ticketNumber?.(entry.originTicketId);
      return number === undefined ? said(`${entry.type}_UNNUMBERED`) : said(entry.type, { number }, { number });
    }
    case 'AUTOMATION_NOTICE_SENT': {
      // ADR-0085 §3: the notice of a rule, said by the rule's name when the panel knows it; never its text nor the address.
      const rule = { rule: context.automationRuleName?.(entry.ruleId) ?? t(`${PREFIX}.actor.AUTOMATION`) };
      return said(entry.type, rule, rule);
    }
    case 'SUBJECT_CHANGED':
    case 'ACKNOWLEDGEMENT_SENT':
    case 'ESCALATION_NOTICE_SENT':
    case 'NOT_SUPPORT_NOTICE_SENT':
      return said(entry.type);
    case 'SATISFACTION_SURVEY_SENT': {
      const assignee = agent(entry.assigneeId);
      const cycle = { cycle: String(entry.resolutionCycle), assignee };
      return said(entry.type, { ...cycle }, cycle);
    }
    case 'SATISFACTION_SURVEY_SKIPPED': {
      const reason = t(`${PREFIX}.surveySkip.${entry.reason}`);
      const cycle = { cycle: String(entry.resolutionCycle), reason };
      return said(entry.type, cycle, cycle);
    }
    case 'SATISFACTION_RATED': {
      const rating = satisfactionRatingLabel(entry.scale, entry.rating, t);
      const reasons = entry.reasonTexts.length === 0 ? t(`${PREFIX}.rated.noReasons`) : entry.reasonTexts.join(', ');
      const comment = entry.comment === null || entry.comment === '' ? t(`${PREFIX}.rated.noComment`) : entry.comment;
      const detail = { rating, reasons, comment, cycle: String(entry.resolutionCycle) };
      return said(entry.type, detail, detail);
    }
  }
}

/** One item of «Todo»: a message of the conversation, or a fact of the history. */
export type TimelineItem<M> = { readonly kind: 'message'; readonly message: M } | { readonly kind: 'fact'; readonly fact: TicketActivityEntry };

/**
 * «Todo» (ADR-0067 §7): the messages in the order the ticket gives them (oldest first) with each fact where it happened. The facts come newest first, as the API pages them, and are
 * turned around, the facts of one instant too (the API breaks those ties newest first); a fact of the same instant as a message goes before it (the ticket opens, then its first
 * message).
 */
export function mergeTimeline<M extends { readonly createdAt: string }>(messages: readonly M[], facts: readonly TicketActivityEntry[]): TimelineItem<M>[] {
  const pending = facts
    .map((fact, index) => ({ fact, index, at: Date.parse(fact.occurredAt) }))
    .sort((a, b) => a.at - b.at || b.index - a.index)
    .map(({ fact }) => fact);
  const items: TimelineItem<M>[] = [];
  for (const message of messages) {
    while (pending.length > 0 && Date.parse(pending[0]!.occurredAt) <= Date.parse(message.createdAt)) items.push({ kind: 'fact', fact: pending.shift()! });
    items.push({ kind: 'message', message });
  }
  return [...items, ...pending.map((fact) => ({ kind: 'fact' as const, fact }))];
}

/** Where the view of an agent is kept in this browser: one key per agent, so two agents who share a browser keep their own. */
export const activityViewKey = (agentId: string): string => `tasuke.ticket.activity-view.${agentId}`;
const isView = (value: unknown): value is ActivityView => typeof value === 'string' && (ACTIVITY_VIEWS as readonly string[]).includes(value);

/** The agent's last choice in this browser; «Conversación» when there is none, it is not a view, or the storage cannot be read (ADR-0067 §9: a convenience, never a preference of the account). */
export function readActivityView(agentId: string, storage: LayoutStorage | null = browserStorage()): ActivityView {
  try {
    const value = storage?.getItem(activityViewKey(agentId));
    return isView(value) ? value : DEFAULT_ACTIVITY_VIEW;
  } catch {
    return DEFAULT_ACTIVITY_VIEW;
  }
}

/** Keeps the agent's choice in this browser. A storage that refuses it is not an error: the next visit opens «Conversación». */
export function storeActivityView(agentId: string, view: ActivityView, storage: LayoutStorage | null = browserStorage()): void {
  try {
    storage?.setItem(activityViewKey(agentId), view);
  } catch {
    // A convenience only.
  }
}
