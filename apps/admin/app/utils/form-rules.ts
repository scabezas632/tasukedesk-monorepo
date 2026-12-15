import { checkCustomFieldValue, resolveCustomFieldForm } from '@tasuke/sdk';
import type { CustomField, CustomFieldCatalog, FormTopic, HostOption, HostOptions, ResolvedCustomField, Topic } from '@tasuke/sdk';
import { activeFields } from './custom-fields';
import { topicLineage } from './topic-tree';

/**
 * ADR-0118 §4-§5, §9: the rules of the «Formulario» page, worked out with the resolver the widget uses (`@tasuke/sdk`), so the page says of each topic exactly what the
 * customer will see. The API decides again when a ticket opens; nothing here is a rule of its own.
 */

/** The topics of the product as the resolver reads them, each with the rules the catalog says it fixes. */
export function formTopicsOf(topics: readonly Topic[], catalog: CustomFieldCatalog): FormTopic[] {
  return topics.map((topic) => ({
    id: topic.id,
    parentTopicId: topic.parentTopicId,
    fieldRules: catalog.topicRules.filter((rule) => rule.topicId === topic.id).map(({ fieldId, rule }) => ({ fieldId, rule })),
  }));
}

/**
 * The rule of every active MANUAL and SUGGESTED field for a topic (`null`: a ticket without one), with where it comes from, given these test values for the conditions.
 * A list of site options (§7) resolves as for a product that sends options (`'LABELLED'`, as an agent reads it) unless test options are given; a CONTEXT field has no rule.
 */
export function rulesFor(catalog: CustomFieldCatalog, topics: readonly Topic[], topicId: string | null, values: Readonly<Record<string, unknown>> = {}, hostOptions: HostOptions = 'LABELLED'): Map<string, ResolvedCustomField> {
  const resolved = resolveCustomFieldForm({ fields: catalog.fields, topics: formTopicsOf(topics, catalog), topicId, values, hostOptions });
  return new Map(resolved.map((rule) => [rule.fieldId, rule]));
}

/** How many fields a topic shows and requires before any condition is met: the summary beside each topic. */
export function topicSummary(catalog: CustomFieldCatalog, topics: readonly Topic[], topicId: string | null): { readonly visible: number; readonly required: number } {
  const rules = [...rulesFor(catalog, topics, topicId).values()];
  return { visible: rules.filter((rule) => rule.rule !== 'HIDDEN').length, required: rules.filter((rule) => rule.rule === 'REQUIRED').length };
}

/** ADR-0152 §6: how many rules a topic fixes itself (not the ones it inherits or takes by default); none for the base form (`null`), which fixes no rules but the defaults. */
export const ownRuleCount = (catalog: CustomFieldCatalog, topicId: string | null): number => (topicId === null ? 0 : catalog.topicRules.filter((rule) => rule.topicId === topicId).length);

/** The fields whose condition this field controls, active ones only. */
export const dependentsOf = (catalog: CustomFieldCatalog, fieldId: string): CustomField[] => activeFields(catalog).filter((field) => field.condition?.fieldId === fieldId);

/**
 * ADR-0118 §5: the fields that may control another one's condition: an active list or multiple selection of fixed options (met when it contains the option, Q8) or a
 * checkbox, filled (or confirmed) by the customer, other than the field itself; never one of site options nor a context field. The API checks the depth and the cycles.
 */
export const controllerCandidates = (catalog: CustomFieldCatalog, fieldId: string | undefined): CustomField[] =>
  activeFields(catalog).filter(
    (field) => field.id !== fieldId && (field.fill === 'MANUAL' || field.fill === 'SUGGESTED') && field.source !== 'HOST' && (field.type === 'SELECT' || field.type === 'MULTI_SELECT' || field.type === 'CHECKBOX'),
  );

/** The values a condition may compare for a controller, with the words the page shows: a list's options, or ticked and not ticked for a checkbox. */
export function conditionChoices(controller: CustomField, words: { readonly ticked: string; readonly notTicked: string }): { readonly value: string; readonly label: string }[] {
  if (controller.type === 'CHECKBOX') return [{ value: 'true', label: words.ticked }, { value: 'false', label: words.notTicked }];
  return controller.options.map((option) => ({ value: option.value, label: option.label }));
}

/**
 * ADR-0118 §1, §9: a list that controls other fields and is seen only under one topic (hidden everywhere else in the tree, and without a topic) is a subtopic in
 * disguise. For each such field, the topic under which it is seen: the highest topic that shows it and holds every other topic that shows it.
 */
export function subtopicWarnings(catalog: CustomFieldCatalog, topics: readonly Topic[]): { readonly field: CustomField; readonly topic: Topic }[] {
  const active = topics.filter((topic) => !topic.archived);
  return activeFields(catalog).flatMap((field) => {
    if ((field.type !== 'SELECT' && field.type !== 'MULTI_SELECT') || dependentsOf(catalog, field.id).length === 0) return [];
    if (rulesFor(catalog, topics, null).get(field.id)?.rule !== 'HIDDEN') return [];
    const showing = active.filter((topic) => rulesFor(catalog, topics, topic.id).get(field.id)?.rule !== 'HIDDEN');
    if (showing.length === 0) return [];
    const within = (topic: Topic, ancestor: Topic): boolean => topicLineage(topics, topic.id).some((step) => step.id === ancestor.id);
    const holder = showing.find((candidate) => showing.every((topic) => within(topic, candidate)));
    return holder === undefined ? [] : [{ field, topic: holder }];
  });
}

/**
 * ADR-0118 §6, §7, §9: what the preview says of a form filled with these test values: the visible fields in order, and the required ones still missing a valid value.
 * A list of site options offers the test options given for its key (none: it is left out, as the widget does without options from the token).
 */
export function previewOf(
  catalog: CustomFieldCatalog,
  topics: readonly Topic[],
  topicId: string | null,
  values: Readonly<Record<string, unknown>>,
  hostOptions: Readonly<Record<string, readonly HostOption[]>> = {},
): { readonly visible: { readonly field: CustomField; readonly rule: ResolvedCustomField }[]; readonly missing: CustomField[] } {
  const rules = rulesFor(catalog, topics, topicId, values, hostOptions);
  const visible = activeFields(catalog).flatMap((field) => {
    const rule = rules.get(field.id);
    return rule === undefined || rule.rule === 'HIDDEN' ? [] : [{ field, rule }];
  });
  const filled = (field: CustomField): boolean => {
    const value = values[field.key];
    if (field.type === 'FILE') return false; // the preview holds no files: a required file field is always missing here (ADR-0143 §12)
    return value !== undefined && value !== '' && checkCustomFieldValue(field, value, hostOptions).ok;
  };
  return { visible, missing: visible.filter(({ field, rule }) => rule.rule === 'REQUIRED' && !filled(field)).map(({ field }) => field) };
}
