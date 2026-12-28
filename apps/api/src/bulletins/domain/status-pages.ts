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

/** How many of the addresses a page had still lead to it: so many at a domain, and so many without one. */
const MAX_FORMER_ADDRESSES = 10;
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

/** The address of a page: at a domain of the installation, alone there (`slug: null`) or with an ending; without a domain, by its ending. */
export interface StatusPageAddress {
  /** The name of the domain, such as `status.example.com`. */
  readonly domain: string | null;
  readonly slug: string | null;
}

/** Where a page is, with the ending that it keeps even when its address does not need it. */
export interface StatusPagePlace {
  /**
   * What its address ends in. No other page of the organization has it, so there is always one for this page, whatever happens to its domain. Nobody sees it while the page has a domain alone:
   * another one that asks for it is given it, and this one keeps another.
   */
  readonly slug: string;
  /** The domain it answers at; `null`: none. */
  readonly domain: string | null;
  /** Whether it has that domain alone, without the ending. */
  readonly alone: boolean;
}

export interface StatusPageSnapshot extends StatusPagePlace {
  /** `null`: the general page. */
  readonly groupId: string | null;
  readonly on: boolean;
  /** Where it was before, as text (`textOf`): those links lead to the page too. First the ones without a domain, and of each kind the last one last. */
  readonly formerAddresses: readonly string[];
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

/** An address as one text, which is how they are kept and compared: `/ibuilder`, `status.example.com/ibuilder`, or `status.example.com` alone. */
const textOf = ({ domain, slug }: StatusPageAddress): string => `${domain ?? ''}${slug === null ? '' : `/${slug}`}`;
/** The address a page is shown at. */
export const addressAt = ({ slug, domain, alone }: StatusPagePlace): StatusPageAddress => ({ domain, slug: alone ? null : slug });
const shownAt = (place: StatusPagePlace): string => textOf(addressAt(place));
/** The addresses a page has: that one, and the one without a domain, where it answers while the installation does not list its own. */
const addressesOf = (place: StatusPagePlace): readonly string[] => [...new Set([textOf({ domain: null, slug: place.slug }), shownAt(place)])];
/** Those that no other page may ask for while this one is on: where somebody sees it. Alone in a domain, that is only the domain. */
const seenAt = (place: StatusPagePlace): readonly string[] => (place.alone ? [shownAt(place)] : addressesOf(place));
/** Every address that leads to a page. */
const leadingTo = (page: StatusPageSnapshot): ReadonlySet<string> => new Set([...addressesOf(page), ...page.formerAddresses]);
/** The addresses to keep of those a page had. A change may leave one of each kind behind, so neither pushes the other out. */
const lastOf = (addresses: readonly string[]): readonly string[] =>
  [false, true].flatMap((atDomain) => addresses.filter((address) => address.startsWith('/') !== atDomain).slice(-MAX_FORMER_ADDRESSES));
/** Where a page is while the installation has these domains: without its own, at its ending, until it is back. */
const placeIn = (domains: readonly string[], { slug, domain, alone }: StatusPagePlace): StatusPagePlace => (domain === null || domains.includes(domain) ? { slug, domain, alone } : { slug, domain: null, alone: false });

/** The first place with that ending, or with a number after it, that has none of the addresses taken. */
function freePlace(base: string, { domain, alone }: Omit<StatusPagePlace, 'slug'>, taken: ReadonlySet<string>): StatusPagePlace {
  for (let n = 1; ; n += 1) {
    const ending = n === 1 ? '' : `-${String(n)}`;
    const place = { slug: `${base.slice(0, MAX_SLUG - ending.length)}${ending}`, domain, alone };
    if (isSlug(place.slug) && !addressesOf(place).some((address) => taken.has(address))) return place;
  }
}

const copyPage = (page: StatusPageSnapshot): StatusPageSnapshot => ({ ...page, formerAddresses: [...page.formerAddresses] });
/** The same page, which no longer had these addresses. */
const withoutFormer = (page: StatusPageSnapshot, addresses: readonly string[]): StatusPageSnapshot => ({ ...page, formerAddresses: page.formerAddresses.filter((former) => !addresses.includes(former)) });

/** A stored document that does not satisfy this is corruption, never a business outcome: loading it throws. The message names the rule and nothing of the data. */
function assertSnapshotInvariants({ pages }: StatusPagesSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The status pages snapshot breaks its invariants: ${rule}`);
  };
  if (new Set(pages.map((page) => page.groupId)).size !== pages.length) broken('two pages of the same group');
  if (pages.some(({ domain, alone }) => alone && domain === null)) broken('a page alone in no domain');
  const addresses = pages.flatMap((page) => [...leadingTo(page)]);
  if (new Set(addresses).size !== addresses.length) broken('an address that leads to two pages');
}

/**
 * ADR-0173 §8: the public status pages of an organization, one for each group of components and a general one. All of them are off until its administrator turns each one on.
 * A single aggregate, like the catalog, because an address is of one page only; its id is the tenant's. It knows neither the groups nor the domains of the installation: whoever asks says which
 * ones there are. Events carry ids only.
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

  /** The page that is on at an address, or was there before, with the address it has now. */
  find(address: StatusPageAddress, domains: readonly string[]): { readonly groupId: string | null; readonly address: StatusPageAddress } | undefined {
    const typed = textOf(address).toLowerCase();
    const found = this.state.pages.find((page) => page.on && leadingTo(page).has(typed));
    return found && { groupId: found.groupId, address: addressAt(placeIn(domains, found)) };
  }

  /** Where a page is, or would be: its own place once it has one, so that renaming its group breaks no link. */
  placeOf(of: StatusPageOf, domains: readonly string[]): StatusPagePlace {
    const own = this.page(of.groupId);
    return own === undefined ? this.proposedPlace(of, domains) : placeIn(domains, own);
  }

  /**
   * One that no page has or had: the domain that has its name, alone; else its ending in the first one, which the general page takes alone, because a system that comes first is not all of
   * them.
   */
  private proposedPlace({ groupId, name }: StatusPageOf, domains: readonly string[]): StatusPagePlace {
    const taken = this.addressesTaken();
    const base = slugFrom(name);
    const named = base === UNNAMED_SLUG ? undefined : domains.find((domain) => domain.split('.').slice(0, -1).includes(base));
    const domain = named ?? domains[0] ?? null;
    return freePlace(base, { domain, alone: domain !== null && (named !== undefined || groupId === null) && !taken.has(domain) }, taken);
  }

  turnOn(of: StatusPageOf, domains: readonly string[], ctx: DomainContext): void {
    const own = this.page(of.groupId);
    if (own?.on === true) return;
    this.put({ ...(own ?? { groupId: of.groupId, ...this.proposedPlace(of, domains), formerAddresses: [] }), on: true });
    this.emit(STATUS_PAGE_TURNED_ON, { componentGroupId: of.groupId }, ctx);
  }

  /** Its address stays kept for it, while nobody gives it to another: turned on again, the links that were sent work. */
  turnOff(groupId: string | null, ctx: DomainContext): void {
    const page = this.page(groupId);
    if (page?.on !== true) return;
    this.put({ ...page, on: false });
    this.emit(STATUS_PAGE_TURNED_OFF, { componentGroupId: groupId }, ctx);
  }

  /**
   * The addresses it had go on leading to it, until another page is given one of them. Alone in a domain, it keeps the ending it had for the address without one. A page that is on is never
   * taken from where it is seen; the ending that it only keeps is given, since nobody could tell whose it is.
   */
  changeAddress(of: StatusPageOf, { domain, slug }: StatusPageAddress, domains: readonly string[], ctx: DomainContext): Result<void, InvalidStatusPageDataError | StatusPageAddressTakenError> {
    if (domain !== null && !domains.includes(domain)) return Err(new InvalidStatusPageDataError('domain'));
    if (slug === null ? domain === null : !isSlug(slug)) return Err(new InvalidStatusPageDataError('slug'));
    const own = this.page(of.groupId);
    const place: StatusPagePlace = { domain, alone: slug === null, slug: slug ?? this.placeOf(of, domains).slug };
    if (own !== undefined && shownAt(own) === shownAt(place)) return Ok(undefined);
    const addresses = addressesOf(place);
    const others = this.state.pages.filter(({ groupId }) => groupId !== of.groupId);
    const there = others.filter((other) => seenAt(placeIn(domains, other)).some((address) => addresses.includes(address)));
    if (there.some(({ on }) => on)) return Err(new StatusPageAddressTakenError(slug === null ? 'domain' : 'slug'));
    // One that is off lets it go, and starts again at another; one that was there before, only that address.
    const kept = others.filter((other) => !there.includes(other)).map((other) => withoutFormer(other, addresses));
    // An address that was only proposed led nowhere.
    const former = own === undefined ? [] : lastOf([...own.formerAddresses, ...addressesOf(own)].filter((address) => !addresses.includes(address)));
    this.state = { ...this.state, pages: kept };
    this.put({ groupId: of.groupId, on: own?.on === true, ...place, formerAddresses: former });
    const keeper = kept.find((other) => other.slug === place.slug);
    if (keeper !== undefined) this.keepAnotherEnding(keeper);
    this.emit(STATUS_PAGE_ADDRESS_CHANGED, { componentGroupId: of.groupId }, ctx);
    return Ok(undefined);
  }

  /** It stays where it is, and nothing about it is said: nobody saw the ending it had. */
  private keepAnotherEnding(page: StatusPageSnapshot): void {
    const place = freePlace(page.slug, page, this.addressesTaken(page.groupId));
    this.put(withoutFormer({ ...page, ...place }, addressesOf(place)));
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

  /** Every address that leads to a page; with a group (`null`: the general page), to any other than its own. */
  private addressesTaken(exceptOf?: string | null): ReadonlySet<string> {
    return new Set(this.state.pages.filter(({ groupId }) => groupId !== exceptOf).flatMap((page) => [...leadingTo(page)]));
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
