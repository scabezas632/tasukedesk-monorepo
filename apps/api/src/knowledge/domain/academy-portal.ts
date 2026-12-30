import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import { parseHexColor } from '../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../shared/kernel/color-contrast.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { AcademyPortalNotReadyError, InvalidAcademyPortalError } from './academy-portal.errors.js';
import type { AcademyPortalField, AcademyPortalNeed } from './academy-portal.errors.js';
import { MAX_ACADEMY_NAME } from './knowledge-settings.js';
import { parseSecureUrl } from './secure-url.js';
import { parseLine } from './text-line.js';

export const ACADEMY_PORTAL_CHANGED = 'knowledge.academy-portal-changed';

/** ADR-0176 §3, «hasta tres». */
export const MAX_PORTAL_LINKS = 3;
/** Bounds the ADR does not fix: the account goes in a button, a link in a header. */
export const MAX_PORTAL_ACCOUNT_NAME = 40;
export const MAX_PORTAL_LINK_LABEL = 40;
export const MAX_PORTAL_WELCOME_TITLE = 100;
export const MAX_PORTAL_WELCOME_TEXT = 500;
export const MAX_PORTAL_URL = 500;

/** Whose the portal is: of a product or of a group of them, as the widget (ADR-0116). */
export type AcademyPortalOwner = { readonly productId: string; readonly groupId?: never } | { readonly groupId: string; readonly productId?: never };

/** ADR-0176 §3: the one the administrator chose, or the browser's. */
export const AcademyPortalLanguage = { ES: 'es', EN: 'en', BROWSER: 'browser' } as const;
export type AcademyPortalLanguage = (typeof AcademyPortalLanguage)[keyof typeof AcademyPortalLanguage];

/** A text in both languages of a portal; `''` in one shows the other. */
export interface PortalText {
  readonly es: string;
  readonly en: string;
}

export interface AcademyPortalLink {
  readonly label: PortalText;
  readonly url: string;
}

export interface AcademyPortalValues {
  readonly on: boolean;
  /** Only of a group, which has no «Nombre de la academia»; `null` while it has none, and always for a product. */
  readonly name: string | null;
  /** The name of one of the domains the installation has for portals; `null` while nobody chose it. */
  readonly domain: string | null;
  /** «Entrar con …». */
  readonly accountName: string | null;
  /** The page of the product that says who its customer is (§4). */
  readonly signInUrl: string | null;
  readonly language: AcademyPortalLanguage;
  /** For who has not signed in yet. Plain text, never HTML. */
  readonly welcome: { readonly title: PortalText; readonly text: PortalText };
  readonly links: readonly AcademyPortalLink[];
  /** ADR-0183: the background of its header, in both themes; `null` for that of the brand. */
  readonly headerColor: HexColor | null;
}

/** Those that change; the others stay as they are. The welcome and the links are replaced whole. */
export type AcademyPortalChanges = { readonly [Setting in Exclude<keyof AcademyPortalValues, 'headerColor'>]?: AcademyPortalValues[Setting] | undefined } & {
  readonly headerColor?: string | null | undefined;
};

/** What a portal does not decide: the domains the installation has for portals, and whether its owner says how it signs its customers. */
export interface AcademyPortalSetting {
  readonly domains: readonly string[];
  readonly identified: boolean;
}

export interface AcademyPortalSnapshot extends AcademyPortalValues {
  readonly owner: AcademyPortalOwner;
  readonly version: number;
  /** Since when it is on in its domain; `null` while it is off. Whoever entered before that has to enter again (§5). */
  readonly onSince: Date | null;
  /** `null` while nobody changed it. */
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
}

const NO_TEXT: PortalText = { es: '', en: '' };
const KEYS = ['on', 'name', 'domain', 'accountName', 'signInUrl', 'language', 'welcome', 'links', 'headerColor'] as const satisfies readonly (keyof AcademyPortalValues)[];

/** Everything that Unicode says starts another line. */
const LINE_BREAKS = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/g;

type Refusal = InvalidAcademyPortalError;
type Parser = (raw: string, max: number) => Result<string, 'INVALID' | 'TOO_LONG'>;

/** A text of several lines, trimmed, in one Unicode form (NFC) and with one kind of line break. */
const parseLines: Parser = (raw, max) => {
  const text = raw.trim().normalize('NFC').replace(LINE_BREAKS, '\n');
  return characterCount(text) > max ? Err('TOO_LONG') : Ok(text);
};

function textOf(raw: PortalText, max: number, field: (language: 'es' | 'en') => AcademyPortalField, parse: Parser = parseLine): Result<PortalText, Refusal> {
  const [es, en] = [parse(raw.es, max), parse(raw.en, max)];
  if (es.isErr()) return Err(new InvalidAcademyPortalError(field('es'), es.unwrapErr()));
  if (en.isErr()) return Err(new InvalidAcademyPortalError(field('en'), en.unwrapErr()));
  return Ok({ es: es.unwrap(), en: en.unwrap() });
}

/** One line, or nothing when it is left blank. */
function lineOf(raw: string | null, max: number, field: AcademyPortalField): Result<string | null, Refusal> {
  return parseLine(raw ?? '', max).map((line) => (line === '' ? null : line)).mapErr((reason) => new InvalidAcademyPortalError(field, reason));
}

function colorOf(raw: string | null): Result<HexColor | null, Refusal> {
  if (raw === null) return Ok(null);
  const color = parseHexColor(raw);
  return color.isSome() ? Ok(color.unwrap()) : Err(new InvalidAcademyPortalError('headerColor', 'INVALID'));
}

function welcomeOf({ title, text }: AcademyPortalValues['welcome']): Result<AcademyPortalValues['welcome'], Refusal> {
  const parsed = textOf(title, MAX_PORTAL_WELCOME_TITLE, (language) => `welcome.title.${language}`);
  if (parsed.isErr()) return Err(parsed.unwrapErr());
  return textOf(text, MAX_PORTAL_WELCOME_TEXT, (language) => `welcome.text.${language}`, parseLines).map((lines) => ({ title: parsed.unwrap(), text: lines }));
}

function linkOf({ label, url }: AcademyPortalLink, index: number): Result<AcademyPortalLink, Refusal> {
  const words = textOf(label, MAX_PORTAL_LINK_LABEL, (language) => `links.${index}.label.${language}`);
  if (words.isErr()) return Err(words.unwrapErr());
  const { es, en } = words.unwrap();
  if (es === '' && en === '') return Err(new InvalidAcademyPortalError(`links.${index}.label.es`, 'REQUIRED'));
  const address = parseSecureUrl(url, MAX_PORTAL_URL);
  if (address.isErr()) return Err(new InvalidAcademyPortalError(`links.${index}.url`, address.unwrapErr()));
  const href = address.unwrap();
  return href === null ? Err(new InvalidAcademyPortalError(`links.${index}.url`, 'REQUIRED')) : Ok({ label: { es, en }, url: href });
}

function linksOf(raw: readonly AcademyPortalLink[]): Result<readonly AcademyPortalLink[], Refusal> {
  if (raw.length > MAX_PORTAL_LINKS) return Err(new InvalidAcademyPortalError('links', 'TOO_LONG'));
  const links: AcademyPortalLink[] = [];
  for (const [index, link] of raw.entries()) {
    const parsed = linkOf(link, index);
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    links.push(parsed.unwrap());
  }
  return Ok(links);
}

/**
 * «Portal de la academia» (ADR-0176 §1-§3): the site, in a domain of its own, where the customers of a product or of a group read its academy. One for each, with the id of its owner; one that
 * nobody set up is off and is not kept.
 */
export class AcademyPortal extends AggregateRoot<string> {
  private constructor(private state: AcademyPortalSnapshot) {
    super(state.owner.productId ?? state.owner.groupId, state.version);
  }

  static initial(owner: AcademyPortalOwner): AcademyPortal {
    return new AcademyPortal({
      owner,
      version: 0,
      onSince: null,
      on: false,
      name: null,
      domain: null,
      accountName: null,
      signInUrl: null,
      language: AcademyPortalLanguage.ES,
      welcome: { title: NO_TEXT, text: NO_TEXT },
      links: [],
      headerColor: null,
      updatedAt: null,
      updatedBy: null,
    });
  }

  static fromSnapshot(snapshot: AcademyPortalSnapshot): AcademyPortal {
    return new AcademyPortal({ ...snapshot });
  }

  get owner(): AcademyPortalOwner {
    return this.state.owner;
  }

  get values(): AcademyPortalValues {
    const { on, name, domain, accountName, signInUrl, language, welcome, links, headerColor } = this.state;
    return { on, name, domain, accountName, signInUrl, language, welcome, links, headerColor };
  }

  /** All or nothing. Records nothing when it stays as it was; the event says which settings changed, and never an address, a name nor a text. */
  change(changes: AcademyPortalChanges, ctx: DomainContext, setting: AcademyPortalSetting): Result<void, InvalidAcademyPortalError | AcademyPortalNotReadyError> {
    const parsed = this.valuesWith(changes, setting.domains);
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    const values = parsed.unwrap();
    const missing = values.on ? this.missing(values, setting) : [];
    if (missing.length > 0) return Err(new AcademyPortalNotReadyError(missing));
    const keys = KEYS.filter((key) => JSON.stringify(values[key]) !== JSON.stringify(this.state[key]));
    if (keys.length === 0) return Ok(undefined);
    const goesOn = this.state.on && this.state.domain === values.domain;
    const onSince = values.on ? (goesOn ? this.state.onSince : ctx.now) : null;
    this.state = { ...this.state, ...values, onSince, updatedAt: ctx.now, updatedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null };
    const { owner } = this.state;
    this.record(eventOf(ACADEMY_PORTAL_CHANGED, { type: 'AcademyPortal', id: this.id, productId: owner.productId ?? null }, { ...owner, keys, on: values.on }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): AcademyPortalSnapshot {
    return { ...this.state };
  }

  /** What it would say with those changes, checked as what is kept is. Nothing changes, and nobody asks for what it lacks to be on. */
  valuesWith(changes: AcademyPortalChanges, domains: readonly string[] = []): Result<AcademyPortalValues, InvalidAcademyPortalError> {
    const { on = this.state.on, language = this.state.language, domain = this.state.domain } = changes;
    if (this.state.owner.productId !== undefined && (changes.name ?? null) !== null) return Err(new InvalidAcademyPortalError('name', 'INVALID'));
    const name = lineOf(changes.name === undefined ? this.state.name : changes.name, MAX_ACADEMY_NAME, 'name');
    if (name.isErr()) return Err(name.unwrapErr());
    if (domain !== null && domain !== this.state.domain && !domains.includes(domain)) return Err(new InvalidAcademyPortalError('domain', 'INVALID'));
    const accountName = lineOf(changes.accountName === undefined ? this.state.accountName : changes.accountName, MAX_PORTAL_ACCOUNT_NAME, 'accountName');
    if (accountName.isErr()) return Err(accountName.unwrapErr());
    const signInUrl = parseSecureUrl(changes.signInUrl === undefined ? this.state.signInUrl : changes.signInUrl, MAX_PORTAL_URL);
    if (signInUrl.isErr()) return Err(new InvalidAcademyPortalError('signInUrl', signInUrl.unwrapErr()));
    const welcome = welcomeOf(changes.welcome ?? this.state.welcome);
    if (welcome.isErr()) return Err(welcome.unwrapErr());
    const links = linksOf(changes.links ?? this.state.links);
    if (links.isErr()) return Err(links.unwrapErr());
    const headerColor = colorOf(changes.headerColor === undefined ? this.state.headerColor : changes.headerColor);
    if (headerColor.isErr()) return Err(headerColor.unwrapErr());
    return Ok({
      on, name: name.unwrap(), domain, accountName: accountName.unwrap(), signInUrl: signInUrl.unwrap(), language, welcome: welcome.unwrap(), links: links.unwrap(), headerColor: headerColor.unwrap(),
    });
  }

  /** What only the installation and its owner decide is asked when it is turned on: one that is on can still be changed after they took it away. */
  private missing({ domain, accountName, signInUrl }: AcademyPortalValues, { domains, identified }: AcademyPortalSetting): readonly AcademyPortalNeed[] {
    const turningOn = !this.state.on;
    const lacks: Readonly<Record<AcademyPortalNeed, boolean>> = {
      domain: domain === null || (turningOn && !domains.includes(domain)),
      accountName: accountName === null,
      signInUrl: signInUrl === null,
      identity: turningOn && !identified,
    };
    return (['domain', 'accountName', 'signInUrl', 'identity'] as const).filter((need) => lacks[need]);
  }
}
