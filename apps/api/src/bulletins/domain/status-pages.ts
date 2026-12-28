import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isKnownTimeZone } from '../../shared/kernel/zoned-time.js';
import { InvalidStatusPageDataError, StatusPageAddressTakenError } from './status-pages.errors.js';

export const STATUS_PAGE_TURNED_ON = 'bulletins.status-page-turned-on';
export const STATUS_PAGE_TURNED_OFF = 'bulletins.status-page-turned-off';
export const STATUS_PAGE_ADDRESS_CHANGED = 'bulletins.status-page-address-changed';
export const STATUS_PAGES_CONFIGURED = 'bulletins.status-pages-configured';

/** How many of the addresses a page had still lead to it. */
const MAX_FORMER_SLUGS = 10;
const MAX_SLUG = 60;
const SLUG = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
/** Where the API answers, at a domain that a page has for itself. */
const RESERVED_SLUGS: ReadonlySet<string> = new Set(['v1']);
/** For a name without a letter or a digit that an address can have. */
const UNNAMED_SLUG = 'status';

/** ADR-0173 §8: how the pages tell the last 90 days: as a list by month, or with a bar of a day each for every component and that list folded below. */
export type StatusPageHistory = 'LIST' | 'BARS';

/** A page of a group, or the general one (`groupId: null`), with the name its address is proposed from. */
export interface StatusPageOf {
  readonly groupId: string | null;
  readonly name: string;
}

/** The page of all the systems whose own page is on. */
export const GENERAL_STATUS_PAGE: StatusPageOf = { groupId: null, name: 'general' };

export interface StatusPageSnapshot {
  /** `null`: the general page. */
  readonly groupId: string | null;
  readonly on: boolean;
  /** What its address ends in. */
  readonly slug: string;
  /** What it ended in before, the last one last: those links lead to the page too. */
  readonly formerSlugs: readonly string[];
}

export interface StatusPagesSnapshot {
  /** The tenant id: an organization has its pages in one place. */
  readonly id: string;
  readonly version: number;
  /** The IANA zone their hours are written in; `null` until somebody turns one on. */
  readonly timeZone: string | null;
  /** Whether the general page shows the components without a group. */
  readonly showsUngrouped: boolean;
  readonly history: StatusPageHistory;
  /** Those that were on once, or have an address somebody chose. */
  readonly pages: readonly StatusPageSnapshot[];
}

export interface StatusPagesSettings {
  readonly timeZone?: string | undefined;
  readonly showsUngrouped?: boolean | undefined;
  readonly history?: StatusPageHistory | undefined;
}

const isPlace = (timeZone: string): boolean => /^[A-Za-z]/.test(timeZone) && isKnownTimeZone(timeZone);
const isSlug = (slug: string): boolean => slug.length <= MAX_SLUG && SLUG.test(slug) && !RESERVED_SLUGS.has(slug);

/** A name as an address can write it: lower case, without accents, and a hyphen for whatever is neither a letter nor a digit. */
const slugFrom = (name: string): string => {
  const plain = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-/, '');
  return plain.slice(0, MAX_SLUG).replace(/-$/, '') || UNNAMED_SLUG;
};

const copyPage = (page: StatusPageSnapshot): StatusPageSnapshot => ({ ...page, formerSlugs: [...page.formerSlugs] });

/** A stored document that does not satisfy this is corruption, never a business outcome: loading it throws. The message names the rule and nothing of the data. */
function assertSnapshotInvariants({ pages }: StatusPagesSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The status pages snapshot breaks its invariants: ${rule}`);
  };
  if (new Set(pages.map((page) => page.groupId)).size !== pages.length) broken('two pages of the same group');
  const slugs = pages.flatMap(({ slug, formerSlugs }) => [slug, ...formerSlugs]);
  if (new Set(slugs).size !== slugs.length) broken('an address that leads to two pages');
}

/**
 * ADR-0173 §8: the public status pages of an organization, one for each group of components and a general one. All of them are off until its administrator turns each one on.
 * A single aggregate, like the catalog, because an address is of one page only; its id is the tenant's. It knows no group: whoever asks says which ones there are. Events carry ids only.
 */
export class StatusPages extends AggregateRoot<string> {
  private changed = false;

  private constructor(private state: StatusPagesSnapshot) {
    super(state.id, state.version);
  }

  /** The pages of an organization that never turned one on: version 0, nothing recorded (the first change is what stores them). */
  static open(tenantId: string): StatusPages {
    return new StatusPages({ id: tenantId, version: 0, timeZone: null, showsUngrouped: false, history: 'LIST', pages: [] });
  }

  static fromSnapshot(snapshot: StatusPagesSnapshot): StatusPages {
    assertSnapshotInvariants(snapshot);
    return new StatusPages({ ...snapshot, pages: snapshot.pages.map(copyPage) });
  }

  /** Whether something changed since it was loaded. */
  get hasChanges(): boolean {
    return this.changed;
  }

  get timeZone(): string | null {
    return this.state.timeZone;
  }

  get showsUngrouped(): boolean {
    return this.state.showsUngrouped;
  }

  get history(): StatusPageHistory {
    return this.state.history;
  }

  toSnapshot(): StatusPagesSnapshot {
    return { ...this.state, version: this.version, pages: this.state.pages.map(copyPage) };
  }

  isOn(groupId: string | null): boolean {
    return this.page(groupId)?.on === true;
  }

  /** The page that is on at an address, with the one it has now when that is one it had before. */
  find(address: string): { readonly groupId: string | null; readonly slug: string } | undefined {
    const typed = address.toLowerCase();
    const found = this.state.pages.find(({ on, slug, formerSlugs }) => on && (slug === typed || formerSlugs.includes(typed)));
    return found === undefined ? undefined : { groupId: found.groupId, slug: found.slug };
  }

  /** What the address of a page ends in, or would: its own once it has one, so that renaming its group breaks no link. */
  slugOf({ groupId, name }: StatusPageOf): string {
    const own = this.page(groupId);
    if (own !== undefined) return own.slug;
    const taken = new Set(this.state.pages.flatMap(({ slug, formerSlugs }) => [slug, ...formerSlugs]));
    const base = slugFrom(name);
    for (let n = 1; ; n += 1) {
      const ending = n === 1 ? '' : `-${String(n)}`;
      const slug = `${base.slice(0, MAX_SLUG - ending.length)}${ending}`;
      if (isSlug(slug) && !taken.has(slug)) return slug;
    }
  }

  turnOn(of: StatusPageOf, ctx: DomainContext): void {
    if (this.isOn(of.groupId)) return;
    this.put({ groupId: of.groupId, slug: this.slugOf(of), formerSlugs: this.page(of.groupId)?.formerSlugs ?? [], on: true });
    this.emit(STATUS_PAGE_TURNED_ON, { componentGroupId: of.groupId }, ctx);
  }

  /** Its address stays kept for it: turned on again, the links that were sent work. */
  turnOff(groupId: string | null, ctx: DomainContext): void {
    const page = this.page(groupId);
    if (page?.on !== true) return;
    this.put({ ...page, on: false });
    this.emit(STATUS_PAGE_TURNED_OFF, { componentGroupId: groupId }, ctx);
  }

  /** The address it had goes on leading to it, until another page is given that one. */
  changeSlug(of: StatusPageOf, slug: string, ctx: DomainContext): Result<void, InvalidStatusPageDataError | StatusPageAddressTakenError> {
    if (!isSlug(slug)) return Err(new InvalidStatusPageDataError('slug'));
    const own = this.page(of.groupId);
    if (own?.slug === slug) return Ok(undefined);
    if (this.state.pages.some((other) => other.groupId !== of.groupId && other.slug === slug)) return Err(new StatusPageAddressTakenError());
    const without = ({ formerSlugs }: StatusPageSnapshot) => formerSlugs.filter((former) => former !== slug);
    // One that was only proposed led nowhere.
    const former = own === undefined ? [] : [...without(own), own.slug].slice(-MAX_FORMER_SLUGS);
    this.state = { ...this.state, pages: this.state.pages.map((other) => ({ ...other, formerSlugs: without(other) })) };
    this.put({ groupId: of.groupId, on: own?.on === true, slug, formerSlugs: former });
    this.emit(STATUS_PAGE_ADDRESS_CHANGED, { componentGroupId: of.groupId }, ctx);
    return Ok(undefined);
  }

  /** What is left out stays as it is. */
  configure(settings: StatusPagesSettings, ctx: DomainContext): Result<void, InvalidStatusPageDataError> {
    if (settings.timeZone !== undefined && !isPlace(settings.timeZone)) return Err(new InvalidStatusPageDataError('timeZone'));
    const { timeZone, showsUngrouped, history } = this.state;
    const next = { timeZone: settings.timeZone ?? timeZone, showsUngrouped: settings.showsUngrouped ?? showsUngrouped, history: settings.history ?? history };
    const changed = [...(next.timeZone === timeZone ? [] : ['TIME_ZONE']), ...(next.showsUngrouped === showsUngrouped ? [] : ['UNGROUPED']), ...(next.history === history ? [] : ['HISTORY'])];
    if (changed.length === 0) return Ok(undefined);
    this.state = { ...this.state, ...next };
    this.changed = true;
    this.emit(STATUS_PAGES_CONFIGURED, { changed, showsUngrouped: next.showsUngrouped }, ctx);
    return Ok(undefined);
  }

  /** Forgets the pages of the groups that are not among these, which frees their addresses. It is no change by itself: a page without its group is nobody's already. */
  keepOnly(groupIds: ReadonlySet<string>): void {
    this.state = { ...this.state, pages: this.state.pages.filter(({ groupId }) => groupId === null || groupIds.has(groupId)) };
  }

  private page(groupId: string | null): StatusPageSnapshot | undefined {
    return this.state.pages.find((page) => page.groupId === groupId);
  }

  private put(page: StatusPageSnapshot): void {
    this.state = { ...this.state, pages: [...this.state.pages.filter((other) => other.groupId !== page.groupId), page] };
    this.changed = true;
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'StatusPages', id: this.id, productId: null }, payload, ctx));
  }
}
