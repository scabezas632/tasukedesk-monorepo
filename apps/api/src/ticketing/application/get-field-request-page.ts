import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import { customFieldValuesAfter, emptyCustomerFields } from '../domain/ticket-custom-fields.js';
import type { CustomFieldDefinition, CustomFieldFormEntry } from '../domain/ticket-custom-fields.js';
import { openFieldRequestOf } from './field-request-access.js';
import type { FieldRequestAccessDeps, FieldRequestClaims } from './field-request-access.js';
import type { FieldAnswerProblem, FieldAnswerProblems } from './field-request-answers.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearanceDirectory } from './ports/public-page-appearance.directory.js';
import type { ReplySettingsDirectory } from './ports/reply-settings.directory.js';

/** `ENOUGH`: no required field is left, only optional ones. `COMPLETE`: no empty field is left. `UNAVAILABLE`: the link does not work; it never says why. */
export type FieldRequestPageState = 'FORM' | 'ENOUGH' | 'COMPLETE' | 'UNAVAILABLE';

export interface FieldRequestPageField {
  readonly key: string;
  readonly definition: CustomFieldDefinition;
  readonly problem: FieldAnswerProblem | null;
  /** What the customer typed in the request being answered, only for a refused answer, to correct it. Never a value of the ticket. */
  readonly typed: readonly string[];
}

export interface FieldRequestPageView {
  readonly state: FieldRequestPageState;
  readonly locale: CustomerLanguage;
  readonly productName: string;
  readonly ticketNumber: string | null;
  /** The look and the texts of the public pages of the product (ADR-0163 §5); the default ones when the page names no product. */
  readonly appearance: PublicPageAppearance;
  readonly required: readonly FieldRequestPageField[];
  readonly optional: readonly FieldRequestPageField[];
  /** The customer has just sent answers that were all saved. */
  readonly saved: boolean;
  /** ADR-0163 §8: until when the link serves; `null` when it does not. */
  readonly expiresAt: Date | null;
}

export interface GetFieldRequestPageQuery {
  readonly claims: FieldRequestClaims | undefined;
  readonly acceptLanguage: string | undefined;
  readonly saved: boolean;
  /** What `CompleteFieldRequest` refused of the answers being shown again, and what was typed in them, by key. */
  readonly problems?: FieldAnswerProblems;
  readonly typed?: Readonly<Record<string, readonly string[]>>;
}

export interface GetFieldRequestPageDeps extends FieldRequestAccessDeps {
  readonly forms: Pick<CustomFieldFormDirectory, 'formOf'>;
  readonly replySettings: ReplySettingsDirectory;
  readonly appearances: PublicPageAppearanceDirectory;
}

/**
 * ADR-0145 §6: what the page of a request shows: the product, the ticket's number and the fields the customer is asked for that are empty NOW, the required ones first
 * and the optional ones last. Never a value the ticket has, a message nor the customer (golden rule 1), and never a field only the product knows. Reading it writes nothing.
 */
export class GetFieldRequestPage {
  constructor(private readonly deps: GetFieldRequestPageDeps) {}

  async execute(query: GetFieldRequestPageQuery): Promise<FieldRequestPageView> {
    const locale = publicPageLocaleOf(query.acceptLanguage);
    const open = await openFieldRequestOf(this.deps, query.claims);
    if (open === undefined) return { state: 'UNAVAILABLE', locale, productName: '', ticketNumber: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, required: [], optional: [], saved: false, expiresAt: null };
    const snapshot = open.ticket.toSnapshot();
    const form = await this.deps.forms.formOf({ productId: open.productId, topicId: snapshot.topicId, values: customFieldValuesAfter(snapshot.customFields, {}), hostOptions: 'LABELLED' });
    const empty = emptyCustomerFields(form, snapshot.customFields);
    const settings = await this.deps.replySettings.replySettingsFor(open.productId);
    return {
      state: empty.required.length > 0 ? 'FORM' : empty.optional.length > 0 ? 'ENOUGH' : 'COMPLETE',
      locale,
      productName: settings.isNone() ? '' : settings.unwrap().productName,
      ticketNumber: snapshot.number,
      appearance: await this.deps.appearances.appearanceOf(open.productId),
      required: empty.required.map((entry) => this.fieldOf(entry, query)),
      optional: empty.optional.map((entry) => this.fieldOf(entry, query)),
      saved: query.saved,
      expiresAt: open.expiresAt,
    };
  }

  private fieldOf(entry: CustomFieldFormEntry, { problems = {}, typed = {} }: GetFieldRequestPageQuery): FieldRequestPageField {
    const told = Object.hasOwn(problems, entry.key) ? (problems[entry.key] as FieldAnswerProblem) : null;
    const problem = told === 'REQUIRED' && entry.rule !== 'REQUIRED' ? null : told; // the other answers made it optional
    return {
      key: entry.key,
      definition: entry.definition ?? { label: entry.key, help: null, type: entry.type, options: [] },
      problem,
      typed: problem !== null && Object.hasOwn(typed, entry.key) ? [...(typed[entry.key] as readonly string[])] : [],
    };
  }
}
