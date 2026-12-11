<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { CustomField } from '@tasuke/sdk';
import { FIELD_RULES, FIELD_TRUSTS, FIELD_TYPES, FILE_CATEGORIES, MAX_FIELD_FILES, MAX_FIELD_OPTIONS, fieldDraftOf, fileSentence, draftProblems, emptyDraft, fillChoices, hasStaticOptions, keyFromLabel, optionValueFromLabel, sourceChoices, withKind } from '../../utils/custom-fields';
import type { DraftProblems, FieldDefinition, FieldDraft } from '../../utils/custom-fields';
import type { FileCategory } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import ConfigDialog from './ConfigDialog.vue';
import CustomFieldConditionEditor from './CustomFieldConditionEditor.vue';

/**
 * Adding or editing a custom field (ADR-0118 §2, §7, §8): its name, its key, type, fill, the source of a list's options and the trust of a context value (chosen once,
 * only in the combinations the catalog takes: they never change after the field exists, so editing shows them read-only), a help line, the fixed options of a list,
 * the rule when no topic says otherwise (a context field has none of what the customer would see: no rule, condition, help or visibility), its condition on another field (`controllers` are the fields that may decide) and who sees it. Each type and rule is said in a sentence of what the customer does, never with an internal value. The dialog checks what
 * is plainly malformed before sending (`draftProblems`) and says the API's refusal in words, beside the input it names when it names one. The parent sends the draft.
 * For a field of the organization (`audience="organization"`, ADR-0120 §3) it asks only the kind and the shared part: the rule, the condition and who sees it are each
 * product's.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    field?: FieldDefinition;
    audience?: 'product' | 'organization';
    /** ADR-0120 §3: a field the product uses from the organization: its name, help and options are shown, never edited; `organizationPage` links to where they are. */
    shared?: boolean;
    organizationPage?: string;
    busy?: boolean; error?: string; errorField?: string; errorReason?: string; controllers?: readonly CustomField[] }>(),
  {
    field: undefined,
    audience: 'product',
    shared: false,
    organizationPage: undefined,
    busy: false,
    error: undefined,
    errorField: undefined,
    errorReason: undefined,
    controllers: () => [],
  },
);
const emit = defineEmits<{ submit: [draft: FieldDraft]; close: [] }>();
const { t, te } = useI18n();
const typeHintId = useId();
const fillHintId = useId();
const sourceHintId = useId();
const trustHintId = useId();
const ruleHintId = useId();
const acceptsHintId = useId();

const isNew = computed(() => props.field === undefined);
const draft = ref<FieldDraft>(emptyDraft());
const problems = ref<DraftProblems>({});
/** Until the administrator types a key (or an option value), it follows the name; afterwards it is theirs. */
const keyTouched = ref(false);
const valueTouched = ref<boolean[]>([]);
/** The count of a FILE field as typed: a number is read from it on every change, so a half-typed one is a problem on submit, never a silent value. */
const maxFilesText = ref('1');

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    draft.value = props.field === undefined ? emptyDraft() : fieldDraftOf(props.field);
    problems.value = {};
    maxFilesText.value = String(draft.value.maxFiles);
    keyTouched.value = props.field !== undefined;
    valueTouched.value = draft.value.options.map(() => true);
  },
  { immediate: true },
);

const setLabel = (label: string): void => {
  draft.value.label = label;
  if (!keyTouched.value) draft.value.key = keyFromLabel(label);
};
const setKey = (key: string): void => {
  keyTouched.value = true;
  draft.value.key = key;
};
const setOptionLabel = (index: number, label: string): void => {
  const option = draft.value.options[index];
  if (option === undefined) return;
  option.label = label;
  if (valueTouched.value[index] !== true) option.value = optionValueFromLabel(label);
};
const setOptionValue = (index: number, value: string): void => {
  const option = draft.value.options[index];
  if (option === undefined) return;
  valueTouched.value[index] = true;
  option.value = value;
};
const addOption = (): void => {
  draft.value.options.push({ label: '', value: '' });
  valueTouched.value.push(false);
};
const removeOption = (index: number): void => {
  draft.value.options.splice(index, 1);
  valueTouched.value.splice(index, 1);
};

const typeOptions = computed(() => FIELD_TYPES.map((type) => ({ value: type, label: t(`config.formFields.types.${type}.name`) })));
const ruleOptions = computed(() => FIELD_RULES.map((rule) => ({ value: rule, label: t(`config.formFields.rules.${rule}.name`) })));
const setType = (type: string): void => {
  draft.value = withKind(draft.value, { type: FIELD_TYPES.find((known) => known === type) ?? 'TEXT' });
};
const fillOptions = computed(() => fillChoices(draft.value.type).map((fill) => ({ value: fill, label: t(`config.formFields.fills.${fill}.name`) })));
const sourceOptions = computed(() => sourceChoices(draft.value).map((source) => ({ value: source, label: t(`config.formFields.sources.${source}.name`) })));
const trustOptions = computed(() => FIELD_TRUSTS.map((trust) => ({ value: trust, label: t(`config.formFields.trusts.${trust}.name`) })));
const setFill = (fill: string): void => {
  draft.value = withKind(draft.value, { fill: fillChoices(draft.value.type).find((known) => known === fill) ?? 'MANUAL' });
};
const setSource = (source: string): void => {
  draft.value = withKind(draft.value, { source: sourceChoices(draft.value).find((known) => known === source) ?? 'STATIC' });
};
const setTrust = (trust: string): void => {
  draft.value = withKind(draft.value, { trust: FIELD_TRUSTS.find((known) => known === trust) ?? 'PAGE' });
};
const isContext = computed(() => draft.value.fill === 'CONTEXT');
/** Whether the dialog asks what a product decides of the field (its rule, condition and who sees it): never for a field of the organization. */
const forProduct = computed(() => props.audience === 'product');
const KEY_TAKEN: readonly string[] = ['CUSTOM_FIELD_KEY_TAKEN', 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN'];
const showsSource = computed(() => sourceChoices(draft.value).length > 1);
/** The kind of an existing field, read-only: «Lista de opciones · Sugerido · Del sitio», «Texto · Contexto · Token firmado». */
const kindText = computed(() => {
  const parts = [t(`config.formFields.types.${draft.value.type}.name`), t(`config.formFields.fills.${draft.value.fill}.name`)];
  if (draft.value.source === 'HOST') parts.push(t('config.formFields.sources.HOST.name'));
  if (draft.value.trust !== null) parts.push(t(`config.formFields.trusts.${draft.value.trust}.name`));
  return parts.join(' · ');
});
const isFile = computed(() => draft.value.type === 'FILE');
const setMaxFiles = (text: string): void => {
  maxFilesText.value = text;
  draft.value.maxFiles = text.trim() === '' ? Number.NaN : Number(text);
};
const fileCategoryOptions = computed(() => FILE_CATEGORIES.map((category) => ({ value: category, label: t(`config.formFields.file.categories.${category}`) })));
/** One category ticked or unticked, kept in the order of the list. */
const toggleCategory = (category: FileCategory, on: boolean): void => {
  draft.value.accepts = FILE_CATEGORIES.filter((candidate) => (candidate === category ? on : draft.value.accepts.includes(candidate)));
};
const setRule = (rule: string): void => {
  draft.value.defaultRule = FIELD_RULES.find((known) => known === rule) ?? 'OPTIONAL';
};

/** The words of a problem of an input: one found here, else the API's refusal when it names this input. */
function problemOf(input: string): string | undefined {
  const found = problems.value[input];
  if (found !== undefined) return t(`config.formFields.problems.${found}`);
  if (props.error !== undefined && KEY_TAKEN.includes(props.error) && input === 'key') return t(`errors.${props.error}`);
  if (props.error === 'INVALID_CUSTOM_FIELD_DATA' && props.errorField === input) return t('config.formFields.problems.INVALID');
  return undefined;
}

/** What is wrong with the condition: a value missing, or the reason the API refused it (a cycle, a chain too deep...). */
const conditionProblem = computed(() => {
  const found = problems.value.condition;
  if (found !== undefined) return t(`config.formFields.problems.${found}`);
  const key = `config.formFields.condition.reasons.${props.errorReason ?? ''}`;
  return props.error === 'CUSTOM_FIELD_CONDITION_INVALID' && props.errorReason !== undefined && te(key) ? t(key) : undefined;
});

function submit(): void {
  problems.value = draftProblems(draft.value, isNew.value);
  if (Object.keys(problems.value).length > 0) return;
  emit('submit', draft.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="isNew ? t('config.formFields.addTitle') : t('config.formFields.editTitle', { name: field?.label ?? '' })"
    :submit-label="isNew ? t('common.add') : t('common.save')"
    :busy="busy"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <div
      v-if="shared"
      class="dialog__shared"
      data-part="shared"
    >
      <p class="dialog__shared-name">
        {{ draft.label }}
      </p>
      <p v-if="draft.help !== ''">
        {{ draft.help }}
      </p>
      <p
        v-if="isFile"
        data-part="shared-file"
      >
        {{ fileSentence(draft, t) }}
      </p>
      <p v-if="draft.options.length > 0">
        {{ t('config.formFields.organization.options', { options: draft.options.map((option) => option.label).join(', ') }) }}
      </p>
      <p class="dialog__sentence">
        {{ t('config.formFields.organization.sharedText') }}
        <NuxtLink
          v-if="organizationPage"
          :to="organizationPage"
        >
          {{ t('config.formFields.organization.sharedLink') }}
        </NuxtLink>
      </p>
    </div>
    <UiInput
      v-else
      :model-value="draft.label"
      :label="t('config.formFields.label')"
      :hint="t('config.formFields.labelHint')"
      required
      data-part="field-label"
      :error="problemOf('label')"
      @update:model-value="setLabel"
    />
    <UiInput
      v-if="isNew"
      :model-value="draft.key"
      :label="t('config.formFields.key')"
      :hint="t('config.formFields.keyHint')"
      required
      data-part="field-key"
      :error="problemOf('key')"
      @update:model-value="setKey"
    />
    <p
      v-else
      class="dialog__fixed"
      data-part="fixed"
    >
      {{ t('config.formFields.fixed', { key: draft.key, kind: kindText }) }}
    </p>
    <div
      v-if="isNew"
      class="dialog__choice"
    >
      <UiSelect
        :model-value="draft.type"
        :label="t('config.formFields.type')"
        :options="typeOptions"
        :described-by="typeHintId"
        data-part="field-type"
        @update:model-value="setType"
      />
      <p
        :id="typeHintId"
        class="dialog__sentence"
      >
        {{ t(`config.formFields.types.${draft.type}.sentence`) }}
      </p>
    </div>
    <div
      v-if="isNew && fillOptions.length > 1"
      class="dialog__choice"
    >
      <UiSelect
        :model-value="draft.fill"
        :label="t('config.formFields.fill')"
        :options="fillOptions"
        :described-by="fillHintId"
        data-part="field-fill"
        @update:model-value="setFill"
      />
      <p
        :id="fillHintId"
        class="dialog__sentence"
      >
        {{ t(`config.formFields.fills.${draft.fill}.sentence`) }}
      </p>
    </div>
    <div
      v-if="isNew && showsSource"
      class="dialog__choice"
    >
      <UiSelect
        :model-value="draft.source"
        :label="t('config.formFields.source')"
        :options="sourceOptions"
        :described-by="sourceHintId"
        data-part="field-source"
        @update:model-value="setSource"
      />
      <p
        :id="sourceHintId"
        class="dialog__sentence"
      >
        {{ t(`config.formFields.sources.${draft.source}.sentence`) }}
      </p>
    </div>
    <div
      v-if="isNew && isContext"
      class="dialog__choice"
    >
      <UiSelect
        :model-value="draft.trust ?? 'PAGE'"
        :label="t('config.formFields.trust')"
        :options="trustOptions"
        :described-by="trustHintId"
        data-part="field-trust"
        @update:model-value="setTrust"
      />
      <p
        :id="trustHintId"
        class="dialog__sentence"
      >
        {{ t(`config.formFields.trusts.${draft.trust ?? 'PAGE'}.sentence`) }}
      </p>
    </div>
    <UiInput
      v-if="!isContext && !shared"
      :model-value="draft.help"
      :label="t('config.formFields.help')"
      :hint="t('config.formFields.helpHint')"
      data-part="field-help"
      :error="problemOf('help')"
      @update:model-value="(help) => (draft.help = help)"
    />
    <UiInput
      v-if="isFile && !shared"
      :model-value="maxFilesText"
      :label="t('config.formFields.file.count')"
      :hint="t('config.formFields.file.countHint')"
      type="number"
      :control-attrs="{ min: '1', max: String(MAX_FIELD_FILES), step: '1' }"
      required
      data-part="field-max-files"
      :error="problemOf('maxFiles')"
      @update:model-value="setMaxFiles"
    />
    <fieldset
      v-if="isFile && !shared"
      class="options"
      data-part="field-accepts"
      :aria-describedby="acceptsHintId"
    >
      <legend class="options__legend">
        {{ t('config.formFields.file.accepts') }}
      </legend>
      <UiCheckbox
        v-for="category in fileCategoryOptions"
        :key="category.value"
        :model-value="draft.accepts.includes(category.value)"
        :label="category.label"
        @update:model-value="(on) => toggleCategory(category.value, on)"
      />
      <p
        :id="acceptsHintId"
        class="dialog__sentence"
        data-part="accepts-hint"
      >
        {{ t('config.formFields.file.acceptsHint') }}
      </p>
    </fieldset>
    <fieldset
      v-if="hasStaticOptions(draft) && !shared"
      class="options"
      data-part="options"
    >
      <legend class="options__legend">
        {{ t('config.formFields.options.title') }}
      </legend>
      <p class="dialog__sentence">
        {{ t('config.formFields.options.hint') }}
      </p>
      <p
        v-if="problemOf('options')"
        class="options__problem"
        role="alert"
      >
        {{ problemOf('options') }}
      </p>
      <div
        v-for="(option, index) in draft.options"
        :key="index"
        class="options__row"
        data-part="option"
      >
        <UiInput
          :model-value="option.label"
          :label="t('config.formFields.options.label', { number: index + 1 })"
          :error="problemOf(`options.${index}.label`)"
          @update:model-value="(label) => setOptionLabel(index, label)"
        />
        <UiInput
          :model-value="option.value"
          :label="t('config.formFields.options.value', { number: index + 1 })"
          :error="problemOf(`options.${index}.value`)"
          @update:model-value="(value) => setOptionValue(index, value)"
        />
        <UiButton
          variant="quiet"
          data-part="remove-option"
          :aria-label="t('config.formFields.options.removeOf', { number: index + 1 })"
          @click="removeOption(index)"
        >
          {{ t('config.formFields.options.remove') }}
        </UiButton>
      </div>
      <UiButton
        variant="secondary"
        data-part="add-option"
        :disabled="draft.options.length >= MAX_FIELD_OPTIONS"
        @click="addOption"
      >
        {{ t('config.formFields.options.add') }}
      </UiButton>
    </fieldset>
    <div
      v-if="!isContext && forProduct"
      class="dialog__choice"
    >
      <UiSelect
        :model-value="draft.defaultRule"
        :label="t('config.formFields.defaultRule')"
        :options="ruleOptions"
        :described-by="ruleHintId"
        data-part="field-default-rule"
        @update:model-value="setRule"
      />
      <p
        :id="ruleHintId"
        class="dialog__sentence"
      >
        {{ t(`config.formFields.rules.${draft.defaultRule}.sentence`) }} {{ t('config.formFields.defaultRuleHint') }}
      </p>
    </div>
    <CustomFieldConditionEditor
      v-if="!isContext && forProduct"
      :model-value="draft.condition"
      :controllers="controllers"
      :problem="conditionProblem"
      @update:model-value="(condition) => (draft.condition = condition)"
    />
    <UiCheckbox
      v-if="!isContext && forProduct"
      :model-value="draft.visibleToCustomer"
      :label="t('config.formFields.visibleToCustomer')"
      data-part="field-visible"
      @update:model-value="(visible) => (draft.visibleToCustomer = visible)"
    />
    <UiCheckbox
      v-if="forProduct"
      :model-value="draft.sharedWithIntegrations"
      :label="t('config.formFields.sharedWithIntegrations')"
      data-part="field-shared"
      @update:model-value="(on) => (draft.sharedWithIntegrations = on)"
    />
    <p class="dialog__sentence">
      {{ t('config.formFields.noPersonalData') }}
    </p>
  </ConfigDialog>
</template>

<style scoped>
.dialog__choice {
  display: grid;
  gap: var(--space-1);
}

.dialog__shared {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.dialog__shared p {
  margin: 0;
}

.dialog__shared-name {
  font-weight: 600;
}

.dialog__sentence,
.dialog__fixed {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.options {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.options__legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.options__problem {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

/* Name and value side by side, the remove button after them; on a phone each takes its own line. */
.options__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-items: end;
}

@media (max-width: 47.99rem) {
  .options__row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
