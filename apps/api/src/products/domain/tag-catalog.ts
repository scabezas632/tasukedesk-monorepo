import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { SlaCompanyNotFoundError } from './product.errors.js';
import { CompanyTagLimitReachedError, CompanyTagNotAvailableError, InvalidTagDataError, TagArchivedError, TagCatalogFullError, TagNameTakenError, TagNotFoundError } from './tag.errors.js';

/** ADR-0091 §1: a fixed palette, so every tag reads in both panel themes. Kept equal to `TAG_COLOR_VALUES` of the contracts by a test there. */
export const TAG_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

/** The catalog is one document per product: a bound keeps it small enough to be read whole by the selector. Archived tags count. */
export const MAX_TAGS_PER_PRODUCT = 500;

/** ADR-0091 §3: the tags a company keeps in one product, the same cap as a ticket's (§2). */
export const MAX_TAGS_PER_COMPANY = 50;

export interface TagSnapshot {
  id: string;
  /** Free text chosen by a product admin ("Riesgo de churn"): never in events or logs. */
  name: string;
  color: TagColor | null;
  /** A tag in use is archived, never deleted: tickets and companies keep pointing at it. */
  archived: boolean;
}

export interface TagCatalogSnapshot {
  /** The product id: a product has exactly one tag catalog. */
  id: string;
  version: number;
  /** In the order they were added. */
  tags: TagSnapshot[];
}

export interface AddTagInput {
  readonly name: string;
  /** The caller's text; `null` for no color. */
  readonly color: string | null;
}

export const TAG_ADDED = 'products.tag-added';
export const TAG_RENAMED = 'products.tag-renamed';
export const TAG_RECOLORED = 'products.tag-recolored';
export const TAG_ARCHIVED = 'products.tag-archived';
export const TAG_RESTORED = 'products.tag-restored';
export const COMPANY_TAGS_CHANGED = 'products.company-tags-changed';

const MAX_NAME = 50;

const cleanName = (name: string): string => name.trim().normalize('NFC');

/** What makes two names "the same tag": letter case, surrounding blanks and the Unicode form of accents do not count (ADR-0091 §1, as topics). */
export const tagNameKey = (name: string): string => cleanName(name).toLowerCase();

const isTagColor = (color: string): color is TagColor => (TAG_COLORS as readonly string[]).includes(color);

function assertSnapshotInvariants(snapshot: TagCatalogSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The tag catalog snapshot breaks its invariants: ${rule}`);
  };
  const { tags } = snapshot;
  if (new Set(tags.map((t) => t.id)).size !== tags.length) broken('duplicated tag id');
  const keys = tags.map((t) => tagNameKey(t.name));
  if (new Set(keys).size !== keys.length) broken('two tags share a name');
  if (tags.some((t) => t.color !== null && !isTagColor(t.color))) broken('a color outside the palette');
}

/**
 * The tags of ONE product (ADR-0091 §1): a single aggregate, because the unique name spans every tag and one document under optimistic concurrency keeps two
 * admins from creating "Churn" and "churn" at once. Its id is the product's. Tags are never removed, only archived, and their ids never change: tickets and
 * companies keep only ids, so a rename shows everywhere. Events carry ids only.
 */
export class TagCatalog extends AggregateRoot<string> {
  private constructor(private state: TagCatalogSnapshot) {
    super(state.id, state.version);
  }

  /** The catalog of a product that has no tag yet: version 0, nothing recorded (the first tag added is what stores it). */
  static open(productId: string): Result<TagCatalog, InvalidTagDataError> {
    if (!isCanonicalUuid(productId)) return Err(new InvalidTagDataError('productId'));
    return Ok(new TagCatalog({ id: productId, version: 0, tags: [] }));
  }

  static fromSnapshot(snapshot: TagCatalogSnapshot): TagCatalog {
    assertSnapshotInvariants(snapshot);
    return new TagCatalog({ ...snapshot, tags: snapshot.tags.map((t) => ({ ...t })) });
  }

  get productId(): string {
    return this.id;
  }

  /** A copy of a tag of the catalog, archived or not; `undefined` for one that is not of this catalog. */
  tag(tagId: string): TagSnapshot | undefined {
    const tag = this.find(tagId);
    return tag === undefined ? undefined : { ...tag };
  }

  /** Every tag, archived ones included, in the order they were added. */
  tags(): TagSnapshot[] {
    return this.state.tags.map((t) => ({ ...t }));
  }

  /** Whether the tag is an ACTIVE tag of this catalog: what may be added to a ticket or a company. */
  isActive(tagId: string): boolean {
    return this.find(tagId)?.archived === false;
  }

  addTag(input: AddTagInput, ctx: DomainContext): Result<string, InvalidTagDataError | TagNameTakenError | TagCatalogFullError> {
    const name = cleanName(input.name);
    if (!isValidName(name)) return Err(new InvalidTagDataError('name'));
    const color = input.color;
    if (color !== null && !isTagColor(color)) return Err(new InvalidTagDataError('color'));
    const holder = this.named(name);
    if (holder !== undefined) return Err(new TagNameTakenError(holder.id, holder.archived));
    if (this.state.tags.length >= MAX_TAGS_PER_PRODUCT) return Err(new TagCatalogFullError(MAX_TAGS_PER_PRODUCT));
    const tag: TagSnapshot = { id: ctx.nextId(), name, color, archived: false };
    this.state = { ...this.state, tags: [...this.state.tags, tag] };
    this.emit(TAG_ADDED, tag.id, ctx);
    return Ok(tag.id);
  }

  /** Idempotent: the name it already has changes nothing and records nothing. A change of letter case alone is a rename. */
  renameTag(tagId: string, newName: string, ctx: DomainContext): Result<void, TagNotFoundError | InvalidTagDataError | TagArchivedError | TagNameTakenError> {
    const tag = this.find(tagId);
    if (tag === undefined) return Err(new TagNotFoundError());
    const name = cleanName(newName);
    if (!isValidName(name)) return Err(new InvalidTagDataError('name'));
    if (tag.archived) return Err(new TagArchivedError());
    if (name === tag.name) return Ok(undefined);
    const holder = this.named(name);
    if (holder !== undefined && holder.id !== tagId) return Err(new TagNameTakenError(holder.id, holder.archived));
    this.replace(tagId, { name });
    this.emit(TAG_RENAMED, tagId, ctx);
    return Ok(undefined);
  }

  /** Idempotent. `null` clears the color. */
  recolorTag(tagId: string, color: string | null, ctx: DomainContext): Result<void, TagNotFoundError | InvalidTagDataError | TagArchivedError> {
    const tag = this.find(tagId);
    if (tag === undefined) return Err(new TagNotFoundError());
    if (color !== null && !isTagColor(color)) return Err(new InvalidTagDataError('color'));
    if (tag.archived) return Err(new TagArchivedError());
    if (tag.color === color) return Ok(undefined);
    this.replace(tagId, { color });
    this.emit(TAG_RECOLORED, tagId, ctx);
    return Ok(undefined);
  }

  /** Idempotent. An archived tag stays on the tickets and companies that have it, and in filters; it is no longer offered to apply. */
  archiveTag(tagId: string, ctx: DomainContext): Result<void, TagNotFoundError> {
    const tag = this.find(tagId);
    if (tag === undefined) return Err(new TagNotFoundError());
    if (tag.archived) return Ok(undefined);
    this.replace(tagId, { archived: true });
    this.emit(TAG_ARCHIVED, tagId, ctx);
    return Ok(undefined);
  }

  /** Idempotent. Its name is still its own: uniqueness already counts archived tags. */
  restoreTag(tagId: string, ctx: DomainContext): Result<void, TagNotFoundError> {
    const tag = this.find(tagId);
    if (tag === undefined) return Err(new TagNotFoundError());
    if (!tag.archived) return Ok(undefined);
    this.replace(tagId, { archived: false });
    this.emit(TAG_RESTORED, tagId, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0091 §3: the catalog decides the whole set of tags a company has in this product and records it (the set, not the difference, so a repeated or late event
   * converges). `current` is what the company has now (kept apart from the catalog: companies are many); `requested` is the caller's set. Each id is kept once, in the
   * order given, canonical. A tag the company does not have yet must be ACTIVE here; one it already has may stay even if archived since. The same set, in any order,
   * records nothing. Recording here moves the catalog's version, so a set never races the archiving of one of its tags. Answers the resulting set.
   */
  setCompanyTags(companyId: string, current: readonly string[], requested: readonly string[], ctx: DomainContext): Result<string[], SlaCompanyNotFoundError | CompanyTagNotAvailableError | CompanyTagLimitReachedError> {
    const company = canonicalUuid(companyId);
    if (company === undefined) return Err(new SlaCompanyNotFoundError());
    const tagIds: string[] = [];
    for (const typed of requested) {
      const id = canonicalUuid(typed);
      if (id === undefined) return Err(new CompanyTagNotAvailableError());
      if (!tagIds.includes(id)) tagIds.push(id);
    }
    if (tagIds.length > MAX_TAGS_PER_COMPANY) return Err(new CompanyTagLimitReachedError(MAX_TAGS_PER_COMPANY));
    const had = new Set(current);
    if (tagIds.some((id) => !had.has(id) && !this.isActive(id))) return Err(new CompanyTagNotAvailableError());
    if (tagIds.length === had.size && tagIds.every((id) => had.has(id))) return Ok([...current]);
    this.record(eventOf(COMPANY_TAGS_CHANGED, { type: 'TagCatalog', id: this.id, productId: this.id }, { companyId: company, productId: this.id, tagIds }, ctx));
    return Ok(tagIds);
  }

  toSnapshot(): TagCatalogSnapshot {
    return { ...this.state, version: this.version, tags: this.state.tags.map((t) => ({ ...t })) };
  }

  private find(tagId: string): TagSnapshot | undefined {
    return this.state.tags.find((t) => t.id === tagId);
  }

  /** The tag, archived or not, with that name, compared by `tagNameKey`. */
  private named(name: string): TagSnapshot | undefined {
    const key = tagNameKey(name);
    return this.state.tags.find((t) => tagNameKey(t.name) === key);
  }

  private replace(tagId: string, change: Partial<TagSnapshot>): void {
    this.state = { ...this.state, tags: this.state.tags.map((t) => (t.id === tagId ? { ...t, ...change } : t)) };
  }

  private emit(type: string, tagId: string, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'TagCatalog', id: this.id, productId: this.id }, { productId: this.id, tagId }, ctx));
  }
}

const isValidName = (name: string): boolean => name !== '' && characterCount(name) <= MAX_NAME;
