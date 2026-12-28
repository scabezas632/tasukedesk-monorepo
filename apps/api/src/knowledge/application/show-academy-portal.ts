import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { AcademyPortalLanguage } from '../domain/academy-portal.js';
import type { AcademyPortalOwner, AcademyPortalValues, PortalText } from '../domain/academy-portal.js';
import type { AcademyPortalRepository } from '../domain/academy-portal.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { AcademyPortalDomain } from './academy-portal.js';
import { academyPortalTitleOf } from './academy-portal-title.js';
import type { AcademyPortalLooks } from './ports/academy-portal-looks.js';
import type { AcademyPortalOwners } from './ports/academy-portal-owners.js';

/** The page of a portal, in the one language it is shown in. */
export interface AcademyPortalPage {
  readonly owner: AcademyPortalOwner;
  /** Its address: `https://academy.example.com`. */
  readonly url: string;
  readonly locale: CustomerLanguage;
  readonly title: string;
  /** «Entrar con …». */
  readonly accountName: string;
  /** `''` for what nobody wrote. */
  readonly welcome: { readonly title: string; readonly text: string };
  readonly links: readonly { readonly label: string; readonly url: string }[];
  readonly appearance: PublicPageAppearance;
}

const languageOf = (chosen: AcademyPortalValues['language'], acceptLanguage: string | undefined): CustomerLanguage =>
  chosen === AcademyPortalLanguage.BROWSER ? publicPageLocaleOf(acceptLanguage) : chosen;
/** «Lo que falte se ve en español», and what only English has is better than nothing. */
const textIn = (text: PortalText, locale: CustomerLanguage): string => text[locale] || text.es || text.en;

interface Deps {
  readonly portals: Pick<AcademyPortalRepository, 'atDomain'>;
  readonly owners: AcademyPortalOwners;
  readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
  readonly looks: AcademyPortalLooks;
  readonly domains: readonly AcademyPortalDomain[];
}

/** ADR-0176 §3: what anybody sees at the domain of a portal. `None` where none is on, and for that of a product that was turned off. */
export class ShowAcademyPortal {
  constructor(private readonly deps: Deps) {}

  async execute({ domain, acceptLanguage }: { readonly domain: string; readonly acceptLanguage?: string | undefined }): Promise<Option<AcademyPortalPage>> {
    const { portals, owners, settings, looks, domains } = this.deps;
    const url = domains.find(({ name }) => name === domain)?.url;
    const found = await portals.atDomain(domain);
    if (url === undefined || found.isNone()) return None;
    const { owner, values } = found.unwrap();
    const [facts, title, appearance] = await Promise.all([owners.find(owner), academyPortalTitleOf(settings, owner, values.name), looks.lookOf(owner, url)]);
    if (facts.isNone() || !facts.unwrap().active || values.accountName === null) return None;
    const locale = languageOf(values.language, acceptLanguage);
    return Some({
      owner,
      url,
      locale,
      title: title ?? facts.unwrap().name,
      accountName: values.accountName,
      welcome: { title: textIn(values.welcome.title, locale), text: textIn(values.welcome.text, locale) },
      links: values.links.map(({ label, url: to }) => ({ label: textIn(label, locale), url: to })),
      appearance,
    });
  }
}
