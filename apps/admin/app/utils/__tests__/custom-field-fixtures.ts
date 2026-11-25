import type { CustomField, CustomFieldCatalog, TopicFieldRule } from '@tasuke/sdk';

/** ADR-0118: a MANUAL field of a product as the catalog lists it, an optional line of text by default. */
export const aField = (overrides: Partial<CustomField> = {}): CustomField => ({
  id: 'f1',
  key: 'projectId',
  label: 'Obra',
  help: null,
  type: 'TEXT',
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [],
  defaultRule: 'OPTIONAL',
  visibleToCustomer: true,
  sharedWithIntegrations: false,
  condition: null,
  archived: false,
  scope: 'PRODUCT',
  ...overrides,
});

/** The catalog of product `p` with these fields and topic rules, 20 active fields at most unless said. */
export const aCatalog = (fields: CustomField[], topicRules: TopicFieldRule[] = [], maxActiveFields = 20): CustomFieldCatalog => ({ productId: 'p', maxActiveFields, fields, topicRules });
