import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { withHeader } from '../../shared/kernel/widget-appearance.js';
import { AcademyPortalLanguage } from '../domain/academy-portal.js';
import type { AcademyPortalNotFoundError, InvalidAcademyPortalError } from '../domain/academy-portal.errors.js';
import type { AcademyPortalChanges, AcademyPortalOwner, AcademyPortalValues, PortalText } from '../domain/academy-portal.js';
import type { AcademyPortalRepository } from '../domain/academy-portal.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { contentsOf, NOTHING_INSIDE } from './academy-contents.js';
import type { AcademyContents, AcademyContentsDeps } from './academy-contents.js';
import { canonicalOwner, ownerFor } from './academy-portal.js';
import type { AcademyPortalDomain } from './academy-portal.js';
import type { AcademyPortalPolicy } from './academy-portal.policy.js';
import { academyPortalTitleOf } from './academy-portal-title.js';
import type { AcademyPortalLooks } from './ports/academy-portal-looks.js';
import type { AcademyPortalOwners } from './ports/academy-portal-owners.js';

/** The page of a portal, in the one language it is shown in. */
export interface AcademyPortalPage {
  readonly owner: AcademyPortalOwner;
  /** Its address: `https://academy.example.com`; `''` in a preview, which asks nothing. */
  readonly url: string;
  readonly locale: CustomerLanguage;
  readonly title: string;
  /** «Entrar con …». */
  readonly accountName: string;
  /** `''` for what nobody wrote. */
  readonly welcome: { readonly title: string; readonly text: string };
  readonly links: readonly { readonly label: string; readonly url: string }[];
  readonly appearance: PublicPageAppearance;
  /** ADR-0183: its header has a colour that its owner's does not, which `appearance` has already. */
  readonly ownHeader: boolean;
  /** What its welcome may say that there is; nothing for who is in already. */
  readonly inside: AcademyContents;
}

const languageOf = (chosen: AcademyPortalValues['language'], acceptLanguage: string | undefined): CustomerLanguage =>
  chosen === AcademyPortalLanguage.BROWSER ? publicPageLocaleOf(acceptLanguage) : chosen;
/** «Lo que falte se ve en español», and what only English has is better than nothing. */
const textIn = (text: PortalText, locale: CustomerLanguage): string => text[locale] || text.es || text.en;
const writtenIn = ({ welcome, links }: AcademyPortalValues, locale: CustomerLanguage): Pick<AcademyPortalPage, 'locale' | 'welcome' | 'links'> => ({
  locale,
  welcome: { title: textIn(welcome.title, locale), text: textIn(welcome.text, locale) },
  links: links.map(({ label, url }) => ({ label: textIn(label, locale), url })),
});

/** ADR-0183: the look of its owner, with the header in the colour of the portal when it has one. */
const wearing = (look: PublicPageAppearance, { headerColor }: AcademyPortalValues): Pick<AcademyPortalPage, 'appearance' | 'ownHeader'> =>
  headerColor === null
    ? { appearance: look, ownHeader: false }
    : { appearance: { ...look, colors: { light: withHeader(look.colors.light, headerColor), dark: withHeader(look.colors.dark, headerColor) } }, ownHeader: true };

interface Deps extends Pick<AcademyContentsDeps, 'courses' | 'articles'> {
  readonly portals: Pick<AcademyPortalRepository, 'atDomain'>;
  readonly owners: Pick<AcademyPortalOwners, 'find' | 'productsOf'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'of' | 'academyNames'>;
  readonly looks: AcademyPortalLooks;
  readonly domains: readonly AcademyPortalDomain[];
}

const insideOf = async (deps: Pick<Deps, 'owners' | 'courses' | 'articles' | 'settings'>, owner: AcademyPortalOwner): Promise<AcademyContents> => contentsOf(deps, await deps.owners.productsOf(owner));

/** ADR-0176 §3: what anybody sees at the domain of a portal. `None` where none is on, and for that of a product that was turned off. */
export class ShowAcademyPortal {
  constructor(private readonly deps: Deps) {}

  async execute({ domain, acceptLanguage, signedIn = false }: { readonly domain: string; readonly acceptLanguage?: string | undefined; readonly signedIn?: boolean }): Promise<Option<AcademyPortalPage>> {
    const { portals, owners, settings, looks, domains } = this.deps;
    const url = domains.find(({ name }) => name === domain)?.url;
    const found = await portals.atDomain(domain);
    if (url === undefined || found.isNone()) return None;
    const { owner, values } = found.unwrap();
    const [facts, title, look] = await Promise.all([owners.find(owner), academyPortalTitleOf(settings, owner, values.name), looks.lookOf(owner, url)]);
    if (facts.isNone() || !facts.unwrap().active || values.accountName === null) return None;
    const { accountName } = values;
    const inside = signedIn ? NOTHING_INSIDE : await insideOf(this.deps, owner);
    return Some({ owner, url, title: title ?? facts.unwrap().name, accountName, inside, ...wearing(look, values), ...writtenIn(values, languageOf(values.language, acceptLanguage)) });
  }
}

export interface PreviewAcademyPortalQuery {
  readonly actor: ActorRef;
  readonly owner: AcademyPortalOwner;
  /** The one to see it in, whatever the portal is in. */
  readonly locale: CustomerLanguage;
  /** What is being written. */
  readonly changes: AcademyPortalChanges;
}

/**
 * ADR-0176 §3, «Una vista previa»: the page as it would be with what is being written, on or not, for who sets it up. It keeps nothing, and asks for nothing that is still missing: without the
 * name of the account, the button has that of its owner.
 */
export class PreviewAcademyPortal {
  constructor(private readonly deps: Omit<Deps, 'portals' | 'domains'> & { readonly portals: Pick<AcademyPortalRepository, 'of'>; readonly policy: AcademyPortalPolicy }) {}

  async execute({ actor, owner: named, locale, changes }: PreviewAcademyPortalQuery): Promise<Result<AcademyPortalPage, ProductAdministrationNotAllowedError | AcademyPortalNotFoundError | InvalidAcademyPortalError>> {
    const owner = canonicalOwner(named);
    const facts = await ownerFor(this.deps, actor, owner);
    if (facts.isErr()) return Err(facts.unwrapErr());
    const written = (await this.deps.portals.of(owner)).valuesWith(changes);
    if (written.isErr()) return Err(written.unwrapErr());
    const [values, { name }] = [written.unwrap(), facts.unwrap()];
    const [title, look, inside] = await Promise.all([academyPortalTitleOf(this.deps.settings, owner, values.name), this.deps.looks.lookOf(owner), insideOf(this.deps, owner)]);
    return Ok({ owner, url: '', title: title ?? name, accountName: values.accountName ?? name, inside, ...wearing(look, values), ...writtenIn(values, locale) });
  }
}
