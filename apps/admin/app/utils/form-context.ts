import type { CustomField, CustomFieldCatalog, HostOption } from '@tasuke/sdk';
import { activeFields, contextFields } from './custom-fields';

/**
 * ADR-0118 §7, §8, §9: the «Contexto» block of the «Formulario» page shows how the product sends what it knows, written with the product's own keys: page context in
 * the widget's `context` attribute and `setContext`, token context in the `tasuke_context` claim, the options of a list of site options in the `tasuke_fields` claim,
 * and a value chosen beforehand in `field-values` and `setFieldValues`. The values are samples; the shapes are the ADR's.
 */

export interface PageExample {
  /** The widget as the page mounts it, the attribute fixed when the page loads. */
  readonly html: string;
  /** The same call in a single-page application, each time something changes. */
  readonly script: string;
}

export interface ContextExamples {
  /** CONTEXT fields of trust PAGE (§8). */
  readonly page?: PageExample;
  /** CONTEXT fields of trust TOKEN, as the claim the token signs (§8). */
  readonly token?: string;
  /** Lists of site options (HOST), as the claim the token signs (§7). */
  readonly hostOptions?: string;
  /** SUGGESTED fields and lists of site options, chosen beforehand by the page (§7). */
  readonly preselect?: PageExample;
}

/** The ADR's own sample options of a list of site options (§7). */
const HOST_SAMPLES: readonly HostOption[] = [
  { value: 'prj_123', label: 'Obra Las Condes' },
  { value: 'prj_456', label: 'Edificio Ñuñoa' },
];

/** A sample value of a field: its first option (a list of it for a multiple selection), the ADR's first site option, a number, a day, a ticked box, or `...` for a text. */
function sampleOf(field: CustomField): string | number | boolean | readonly string[] {
  const option = field.source === 'HOST' ? (HOST_SAMPLES[0]?.value ?? '...') : (field.options[0]?.value ?? '...');
  if (field.type === 'SELECT') return option;
  if (field.type === 'MULTI_SELECT') return [option];
  if (field.type === 'NUMBER') return 12;
  if (field.type === 'CHECKBOX') return true;
  if (field.type === 'DATE') return '2026-01-31';
  return '...';
}

/** A value as a JavaScript literal: strings in single quotes (keys and option values never hold one), a list in brackets. */
const literal = (value: string | number | boolean | readonly string[]): string =>
  typeof value === 'string' ? `'${value}'` : Array.isArray(value) ? `[${value.map((item) => `'${item}'`).join(', ')}]` : String(value);

/** The page example of one widget attribute and its method, for these fields with sample values. */
function pageExample(fields: readonly CustomField[], attribute: string, method: string): PageExample {
  const values = Object.fromEntries(fields.map((field) => [field.key, sampleOf(field)]));
  const object = fields.map((field) => `${field.key}: ${literal(sampleOf(field))}`).join(', ');
  return {
    html: `<tasuke-launcher product-key="..." ${attribute}='${JSON.stringify(values)}'></tasuke-launcher>`,
    script: `document.querySelector('tasuke-launcher').${method}({ ${object} });`,
  };
}

/** The `tasuke_fields` claim, each option on its line as the ADR writes it. */
function hostClaim(fields: readonly CustomField[]): string {
  const options = HOST_SAMPLES.map((option, index) => `        { "value": ${JSON.stringify(option.value)}, "label": ${JSON.stringify(option.label)} }${index < HOST_SAMPLES.length - 1 ? ',' : ''}`);
  const entries = fields.map((field, index) => [`    ${JSON.stringify(field.key)}: {`, '      "options": [', ...options, '      ]', `    }${index < fields.length - 1 ? ',' : ''}`]);
  return ['{', '  "tasuke_fields": {', ...entries.flat(), '  }', '}'].join('\n');
}

/** The examples for what the active fields of the catalog use; a way the product has no field for is left out. */
export function contextExamples(catalog: CustomFieldCatalog): ContextExamples {
  const context = contextFields(catalog);
  const page = context.filter((field) => field.trust === 'PAGE');
  const token = context.filter((field) => field.trust === 'TOKEN');
  const host = activeFields(catalog).filter((field) => field.fill !== 'CONTEXT' && field.source === 'HOST');
  const preselected = activeFields(catalog).filter((field) => field.fill === 'SUGGESTED' || (field.fill !== 'CONTEXT' && field.source === 'HOST'));
  return {
    ...(page.length > 0 ? { page: pageExample(page, 'context', 'setContext') } : {}),
    ...(token.length > 0 ? { token: JSON.stringify({ tasuke_context: Object.fromEntries(token.map((field) => [field.key, sampleOf(field)])) }, null, 2) } : {}),
    ...(host.length > 0 ? { hostOptions: hostClaim(host) } : {}),
    ...(preselected.length > 0 ? { preselect: pageExample(preselected, 'field-values', 'setFieldValues') } : {}),
  };
}

/** ADR-0118 §9: the test options the preview gives every active list of site options, by key, as if the customer's token signed them. */
export function previewHostOptions(catalog: CustomFieldCatalog, samples: readonly HostOption[]): Record<string, readonly HostOption[]> {
  return Object.fromEntries(activeFields(catalog).filter((field) => field.fill !== 'CONTEXT' && field.source === 'HOST').map((field) => [field.key, samples]));
}
