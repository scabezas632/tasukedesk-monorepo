import type { TicketCustomFieldValue as WireTicketCustomFieldValue } from '@tasuke/contracts';
import type { TicketCustomFieldView } from '../../application/get-ticket.js';
import type { CustomFieldChange, CustomFieldSnapshotValue, TicketCustomFieldData, TicketCustomFieldLabel } from '../../domain/ticket-custom-fields.js';

const isList = (v: TicketCustomFieldData | TicketCustomFieldLabel): v is readonly string[] => Array.isArray(v);
const dataToWire = (v: TicketCustomFieldData): string | number | boolean | string[] => (isList(v) ? [...v] : v);
const labelToWire = (v: TicketCustomFieldLabel): string | string[] => (isList(v) ? [...v] : v);

/** ADR-0118 §3: one value of a ticket as the wire carries it, copied (a MULTI_SELECT's list included) so a response never shares the aggregate's arrays. */
export const customFieldValueToWire = (v: TicketCustomFieldView): WireTicketCustomFieldValue => ({
  fieldId: v.fieldId,
  key: v.key,
  ...(v.type === undefined ? {} : { type: v.type }),
  fill: v.fill,
  ...(v.trust === undefined ? {} : { trust: v.trust }),
  value: dataToWire(v.value),
  ...(v.label === undefined ? {} : { label: labelToWire(v.label) }),
  ...(v.files === undefined ? {} : { files: v.files.map((file) => ({ ...file })) }), // ADR-0143 §12: a FILE value's files, as `{ id, filename, size, contentType, expired }`
});

export const customFieldValuesToWire = (values: readonly TicketCustomFieldView[] | undefined): WireTicketCustomFieldValue[] => (values ?? []).map(customFieldValueToWire);

/**
 * ADR-0118 §8, §10: the values a customer reads. The use case already answers only fields visible to them; a CONTEXT value and a `trust` (which only a CONTEXT value
 * has) are dropped here too, so no slip of the form can show the customer what the product sent about them.
 */
export const customerCustomFieldValuesToWire = (values: readonly TicketCustomFieldView[] | undefined): WireTicketCustomFieldValue[] =>
  (values ?? []).flatMap((v) => {
    if (v.fill === 'CONTEXT') return [];
    const wire = customFieldValueToWire({ fieldId: v.fieldId, key: v.key, ...(v.type === undefined ? {} : { type: v.type }), fill: v.fill, value: v.value, ...(v.label === undefined ? {} : { label: v.label }), ...(v.files === undefined ? {} : { files: v.files }) });
    return [{ ...wire, ...(v.heldFiles === undefined ? {} : { heldFiles: v.heldFiles.map((file) => ({ ...file })) }) }]; // ADR-0194 §4: theirs only, an agent reads what the scanner said
  });

const snapshotToWire = (v: CustomFieldSnapshotValue | null) => (v === null ? null : { value: dataToWire(v.value), ...(v.label === undefined ? {} : { label: labelToWire(v.label) }) });

/** The changes of a CUSTOM_FIELDS_CHANGED history line, copied for the wire. */
export const customFieldChangesToWire = (changes: readonly CustomFieldChange[]) => changes.map((c) => ({ fieldId: c.fieldId, key: c.key, from: snapshotToWire(c.from), to: snapshotToWire(c.to) }));
