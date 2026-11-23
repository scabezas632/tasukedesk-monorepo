import type { AddOrganizationCustomFieldRequest, ChangeOrganizationCustomFieldRequest, OrganizationCustomField, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import { draftOptions } from './custom-fields';
import type { FieldDraft } from './custom-fields';
import type { ProductChoice } from './platform-admin';

/**
 * ADR-0120: what the «Campos de la organización» page reads of the organization's catalog. A field there has a kind (key, type, fill, source, trust; fixed for life)
 * and a part every adopting product shares (name, help, fixed options); what each product decides is the product's, on its «Formulario» page. The API keeps every rule.
 */

export const activeOrganizationFields = (catalog: OrganizationCustomFieldCatalog): OrganizationCustomField[] => catalog.fields.filter((field) => !field.archived);
export const archivedOrganizationFields = (catalog: OrganizationCustomFieldCatalog): OrganizationCustomField[] => catalog.fields.filter((field) => field.archived);

/** ADR-0120 §4: the active fields of the organization against its own ceiling (30, the platform's). */
export function organizationFieldLimit(catalog: OrganizationCustomFieldCatalog): { readonly active: number; readonly max: number; readonly reached: boolean } {
  const active = activeOrganizationFields(catalog).length;
  return { active, max: catalog.maxActiveFields, reached: active >= catalog.maxActiveFields };
}

/** §3: the shared part a draft sends: the name, the help and the fixed options, trimmed. */
export function organizationChangeRequestOf(draft: FieldDraft): ChangeOrganizationCustomFieldRequest {
  const help = draft.help.trim();
  return { label: draft.label.trim(), help: help === '' ? null : help, options: draftOptions(draft) };
}

/** §1: a new field of the organization: its kind (`trust` only for a CONTEXT field), then its shared part; never a rule, a condition or who sees it. */
export function organizationAddRequestOf(draft: FieldDraft): AddOrganizationCustomFieldRequest {
  return {
    key: draft.key.trim(),
    type: draft.type,
    fill: draft.fill,
    source: draft.source,
    ...(draft.fill === 'CONTEXT' ? { trust: draft.trust ?? 'PAGE' } : {}),
    ...organizationChangeRequestOf(draft),
  };
}

/** §7: the products a refusal names by id, said by their names in that order; the ones the page does not know are only counted. */
export function namesOfProducts(productIds: readonly string[], products: readonly Pick<ProductChoice, 'id' | 'name'>[]): { readonly names: string[]; readonly unknown: number } {
  const names = productIds.flatMap((productId) => products.filter((product) => product.id === productId).map((product) => product.name));
  return { names, unknown: productIds.length - names.length };
}

const CODE = /^[A-Z][A-Z0-9_]*$/;

/** §2: the i18n key of one product's outcome in a bulk adoption: its own sentence when the copy has one, else a general one (never the raw code). */
export function adoptionOutcomeKey(outcome: string, hasMessage: (key: string) => boolean): string {
  const key = `organizationFields.adopt.outcomes.${outcome}`;
  return CODE.test(outcome) && hasMessage(key) ? key : 'organizationFields.adopt.outcomes.other';
}
