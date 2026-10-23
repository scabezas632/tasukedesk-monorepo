import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isTicketPriority } from './ticket-vocabulary.js';
import type { TicketPriority } from './ticket-vocabulary.js';
import { InvalidZendeskImportSetupError } from './zendesk-import.errors.js';
import type { ZendeskImportSetupSection } from './zendesk-import.errors.js';

/** ADR-0079 §8: the mapping of the organization was saved (in the editor, or imported from the command's JSON). Ids and a closed word only. */
export const ZENDESK_IMPORT_SETUP_CHANGED = 'ticketing.zendesk-import-setup-changed';
/** ADR-0079 §7, §8: the organization finished its migration: the token is deleted and the mapping and runs stay as read-only history. */
export const ZENDESK_IMPORT_FINISHED = 'ticketing.zendesk-import-finished';

const AGGREGATE_TYPE = 'ZendeskImportSetup';

/** The four Zendesk priorities (a ticket may have none). */
export const ZENDESK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type ZendeskPriority = (typeof ZENDESK_PRIORITIES)[number];

/** Where a saved mapping came from: the panel's editor, or a file in the command's format. */
export type ZendeskImportSetupSource = 'EDITOR' | 'FILE';

/**
 * The mapping of ADR-0078 §3 as the organization keeps it (ADR-0079 §3), keyed by Zendesk id written in decimal digits: each brand → a product and the
 * connected mailbox its replies leave from; each group → a team (optional: a ticket of an unmapped group goes to its product's help desk); each custom status
 * → a status; the priorities that differ from the default. The same content as the command's mapping file. PERSONAL DATA: none (the mailbox is the
 * organization's own address, never a customer's).
 */
export interface ZendeskImportMapping {
  readonly brands: Readonly<Record<string, { readonly productId: string; readonly mailboxAddress: string }>>;
  readonly groups: Readonly<Record<string, string>>;
  readonly customStatuses: Readonly<Record<string, string>>;
  readonly priorities: Readonly<Partial<Record<ZendeskPriority, TicketPriority>>>;
}

export const EMPTY_ZENDESK_IMPORT_MAPPING: ZendeskImportMapping = Object.freeze({ brands: {}, groups: {}, customStatuses: {}, priorities: {} });

export interface ZendeskImportSetupSnapshot {
  readonly id: string;
  readonly version: number;
  readonly mapping: ZendeskImportMapping;
  readonly updatedAt: Date;
  /** The administrator who saved it last; null for the system. */
  readonly updatedBy: string | null;
  /** When the migration finished (ADR-0079 §7); null while it is open. */
  readonly finishedAt: Date | null;
}

const ZENDESK_ID = /^[1-9]\d{0,19}$/;
const MAX_ADDRESS = 254;

const copyMapping = (m: ZendeskImportMapping): ZendeskImportMapping => ({
  brands: Object.fromEntries(Object.entries(m.brands).map(([id, brand]) => [id, { ...brand }])),
  groups: { ...m.groups },
  customStatuses: { ...m.customStatuses },
  priorities: { ...m.priorities },
});
const copyOf = (s: ZendeskImportSetupSnapshot): ZendeskImportSetupSnapshot => ({ ...s, mapping: copyMapping(s.mapping) });

/** Ids of Tasuke canonicalized; a key that is not a Zendesk id or a value that is not an id names its section, never the value. */
function normalize(mapping: ZendeskImportMapping): Result<ZendeskImportMapping, InvalidZendeskImportSetupError> {
  const refuse = (section: ZendeskImportSetupSection) => Err(new InvalidZendeskImportSetupError(section));
  const brands: Record<string, { productId: string; mailboxAddress: string }> = {};
  for (const [id, brand] of Object.entries(mapping.brands)) {
    const productId = canonicalUuid(brand.productId);
    const mailboxAddress = brand.mailboxAddress.trim();
    if (!ZENDESK_ID.test(id) || productId === undefined || mailboxAddress === '' || mailboxAddress.length > MAX_ADDRESS) return refuse('brands');
    brands[id] = { productId, mailboxAddress };
  }
  const idsOf = (section: 'groups' | 'customStatuses'): Record<string, string> | undefined => {
    const out: Record<string, string> = {};
    for (const [id, value] of Object.entries(mapping[section])) {
      const canonical = canonicalUuid(value);
      if (!ZENDESK_ID.test(id) || canonical === undefined) return undefined;
      out[id] = canonical;
    }
    return out;
  };
  const groups = idsOf('groups');
  if (groups === undefined) return refuse('groups');
  const customStatuses = idsOf('customStatuses');
  if (customStatuses === undefined) return refuse('customStatuses');
  for (const [key, value] of Object.entries(mapping.priorities)) {
    if (!(ZENDESK_PRIORITIES as readonly string[]).includes(key) || value === undefined || !isTicketPriority(value)) return refuse('priorities');
  }
  return Ok({ brands, groups, customStatuses, priorities: { ...mapping.priorities } });
}

/**
 * The setup of the Zendesk import of an organization (ADR-0079 §3): one per organization, holding the mapping a run imports with. Whether the products,
 * mailboxes, teams and statuses it names exist and belong together is the use case's (it asks the other contexts); the aggregate keeps the shape and the
 * migration's end (§7): once finished it is history, and the use cases refuse to change it unless the organization connected again.
 */
export class ZendeskImportSetup extends AggregateRoot<string> {
  private constructor(private state: ZendeskImportSetupSnapshot) {
    super(state.id, state.version);
  }

  static define(mapping: ZendeskImportMapping, source: ZendeskImportSetupSource, ctx: DomainContext): Result<ZendeskImportSetup, InvalidZendeskImportSetupError> {
    const normalized = normalize(mapping);
    if (normalized.isErr()) return normalized;
    const setup = new ZendeskImportSetup({ id: ctx.nextId(), version: 0, mapping: EMPTY_ZENDESK_IMPORT_MAPPING, updatedAt: ctx.now, updatedBy: null, finishedAt: null });
    setup.apply(normalized.unwrap(), source, ctx);
    return Ok(setup);
  }

  static fromSnapshot(snapshot: ZendeskImportSetupSnapshot): ZendeskImportSetup {
    return new ZendeskImportSetup(copyOf(snapshot));
  }

  get mapping(): ZendeskImportMapping {
    return copyMapping(this.state.mapping);
  }

  get isFinished(): boolean {
    return this.state.finishedAt !== null;
  }

  get finishedAt(): Date | null {
    return this.state.finishedAt === null ? null : new Date(this.state.finishedAt);
  }

  /** A run can start from it: at least one brand is mapped (a brand without a product is left out of the import, ADR-0079 §3). */
  get isComplete(): boolean {
    return Object.keys(this.state.mapping.brands).length > 0;
  }

  /** Replaces the whole mapping. A finished setup that is saved again is open again (the organization connected anew to import more). */
  replace(mapping: ZendeskImportMapping, source: ZendeskImportSetupSource, ctx: DomainContext): Result<void, InvalidZendeskImportSetupError> {
    const normalized = normalize(mapping);
    if (normalized.isErr()) return normalized;
    this.apply(normalized.unwrap(), source, ctx);
    return Ok(undefined);
  }

  /** Ends the migration (ADR-0079 §7). False when it was finished already: nothing changes and nothing is recorded. */
  finish(ctx: DomainContext): boolean {
    if (this.isFinished) return false;
    this.state = { ...this.state, finishedAt: ctx.now };
    this.record(eventOf(ZENDESK_IMPORT_FINISHED, this.ref(), { setupId: this.id }, ctx));
    return true;
  }

  toSnapshot(): ZendeskImportSetupSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  private apply(mapping: ZendeskImportMapping, source: ZendeskImportSetupSource, ctx: DomainContext): void {
    const updatedBy = ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null;
    this.state = { ...this.state, mapping, updatedAt: ctx.now, updatedBy, finishedAt: null };
    this.record(eventOf(ZENDESK_IMPORT_SETUP_CHANGED, this.ref(), { setupId: this.id, source }, ctx));
  }

  private ref() {
    return { type: AGGREGATE_TYPE, id: this.id, productId: null };
  }
}
