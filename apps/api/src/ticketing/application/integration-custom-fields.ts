import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { customFieldTextsOf } from '../domain/ticket-custom-fields.js';
import type { CustomFieldCatalogField, CustomFieldDefinitionType, TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';

/** ADR-0118 §12: one value an integration may show, by its field's label and the text a template would show of it, with its field's type. */
export interface IntegrationCustomField {
  readonly fieldId: string;
  readonly key: string;
  readonly label: string;
  readonly text: string;
  /** A `TEXT` is what a person wrote (ADR-0070): whoever posts it also asks whether the organization shows message content. */
  readonly type: CustomFieldDefinitionType;
}

/**
 * ADR-0118 §12, Q11: the values an integration may show, in catalog order: those of a field with `sharedWithIntegrations` now, never one the page reported (a
 * CONTEXT field with trust PAGE decides and shows nothing, §8: by the catalog and by the value alike). The system context is not a custom field, so it never
 * comes here. A value of a field the catalog no longer has is left out. Where it may go (internal channels, the content setting for a TEXT) is the caller's.
 * Values are never logged (golden rule 7).
 */
/** ADR-0118 §12, §8: whether a field of the catalog may reach an integration: `sharedWithIntegrations` now, and never a CONTEXT field the page reports. */
export const isIntegrationField = (field: CustomFieldCatalogField): boolean => field.sharedWithIntegrations === true && (field.fill !== 'CONTEXT' || field.trust === 'TOKEN');

/**
 * ADR-0143 §11: what an integration shows of a `FILE` value: how many files it holds, in the wording of the attachments of a message («N adjuntos» / «N attachments»).
 * Never an attachment id or a name or an address to download one; the names are the integration's own step, and only while the organization shows message content.
 */
export const fileCountTextOf = (count: number, language: CustomerLanguage): string =>
  language === 'es' ? `${count} ${count === 1 ? 'adjunto' : 'adjuntos'}` : `${count} ${count === 1 ? 'attachment' : 'attachments'}`;

/**
 * ADR-0104 §4: a file name as text an assistant reads: control and format characters (a NUL, a newline, a bidirectional override) become a space, so a name reads
 * as one plain line and never as structure. The one rule `get_ticket_conversation` applies to the names of a message's files.
 */
export const plainFileNameOf = (name: string): string => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/gu, ' ').trim();

export function integrationCustomFieldsOf(catalog: readonly CustomFieldCatalogField[], values: readonly TicketCustomFieldValue[], language: CustomerLanguage): IntegrationCustomField[] {
  const shared = catalog.filter(isIntegrationField);
  const ids = new Set(shared.map((field) => field.fieldId));
  const kept = values.filter((v) => ids.has(v.fieldId) && v.trust !== 'PAGE');
  const texts = customFieldTextsOf(kept, () => true, language);
  // A FILE value has no text (its ids are attachment ids): only how many files it holds, none when it holds none.
  for (const v of kept) if (v.type === 'FILE' && Array.isArray(v.value) && v.value.length > 0) texts[v.key] = fileCountTextOf(v.value.length, language);
  return shared.flatMap((field): IntegrationCustomField[] => {
    const value = kept.find((v) => v.fieldId === field.fieldId);
    const text = value === undefined ? undefined : texts[value.key];
    return value === undefined || text === undefined ? [] : [{ fieldId: field.fieldId, key: field.key, label: field.label ?? field.key, text, type: value.type ?? field.type }];
  });
}
