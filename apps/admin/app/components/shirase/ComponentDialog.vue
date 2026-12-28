<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ServiceCatalog } from '@tasuke/sdk';
import { useCatalogDialog } from '../../composables/useServiceCatalog';
import type { SubmitCatalog } from '../../composables/useServiceCatalog';
import { problemMessageKey } from '../../utils/problem';
import { cleanName } from '../../utils/product-config';
import { audienceError, audienceMode, audienceOf, audienceRequest, onPublicPage, widensComponent } from '../../utils/service-catalog';
import type { AudienceError, CatalogComponent } from '../../utils/service-catalog';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import AudienceField from './AudienceField.vue';

/** ADR-0173 §3: a component, new or edited. Inside a group it is seen where the group is; without one, it chooses its widgets, and the general page is a setting of its own (§8). */
const props = defineProps<{ open: boolean; component?: CatalogComponent; groupId: string | null; catalog: ServiceCatalog; submit: SubmitCatalog }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();
const dialog = useCatalogDialog(props.submit);

const name = ref('');
const description = ref('');
/** Empty for no group. */
const group = ref('');
const audience = ref(audienceOf());
const invalidName = ref<string>();
const invalidAudience = ref<AudienceError>();
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    name.value = props.component?.name ?? '';
    description.value = props.component?.description ?? '';
    group.value = props.groupId ?? '';
    audience.value = audienceOf(props.component?.visibility);
    invalidName.value = undefined;
    invalidAudience.value = undefined;
    dialog.reset();
  },
  { immediate: true },
);
/** What it has of its own: nothing when it is new or inside a group. */
const stored = computed(() => props.component?.visibility);
const mode = computed(() => audienceMode(props.catalog.widgets, stored.value));
const groups = computed(() => [{ value: '', label: t('shirase.components.ungrouped') }, ...props.catalog.groups.map((entry) => ({ value: entry.id, label: entry.name }))]);

const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
const NAME_CODES = ['SERVICE_COMPONENT_NAME_TAKEN'];
const AUDIENCE_CODES = ['VISIBILITY_REQUIRED', 'WIDGET_NOT_AVAILABLE'];
const beside = (codes: readonly string[]): string | undefined => (dialog.code.value !== undefined && codes.includes(dialog.code.value) ? said(dialog.code.value) : undefined);
const nameError = computed(() => invalidName.value ?? beside(NAME_CODES));
const AUDIENCE_COPY = { CHOICE: 'shirase.components.audience.choose', WIDGET: 'shirase.components.audience.pickWidget' } as const;
const audienceMessage = computed(() => (invalidAudience.value === undefined ? beside(AUDIENCE_CODES) : t(AUDIENCE_COPY[invalidAudience.value])));
// Without the question on screen there is no field to say it beside.
const besideFields = computed(() => (group.value === '' && mode.value === 'ASK' ? [...NAME_CODES, ...AUDIENCE_CODES] : NAME_CODES));
const general = computed(() => (dialog.code.value === undefined || besideFields.value.includes(dialog.code.value) ? undefined : dialog.code.value));

const chosenGroup = computed(() => (group.value === '' ? null : group.value));
const isPublic = computed(() => onPublicPage(props.catalog, chosenGroup.value));
const widens = computed(() => props.component !== undefined && widensComponent(props.catalog, props.component, props.groupId, chosenGroup.value, audience.value));

async function save(): Promise<void> {
  const cleaned = cleanName(name.value);
  invalidName.value = cleaned.ok ? undefined : t(cleaned.reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong');
  invalidAudience.value = group.value === '' ? audienceError(mode.value, audience.value, stored.value) : undefined;
  if (!cleaned.ok || invalidAudience.value !== undefined) return;
  const text = description.value.trim();
  const visibility = group.value === '' ? audienceRequest(mode.value, audience.value, stored.value) : undefined;
  const body = { name: cleaned.value, ...(text === '' ? {} : { description: text }), ...(visibility === undefined ? {} : { visibility }) };
  const asked = { ...body, groupId: chosenGroup.value };
  const done = await dialog.run(props.component === undefined ? { kind: 'component.add', body: asked } : { kind: 'component.change', id: props.component.id, body: asked });
  if (done) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(component === undefined ? 'shirase.components.component.newTitle' : 'shirase.components.component.editTitle')"
    :submit-label="component === undefined ? t('shirase.components.component.create') : t('common.save')"
    :busy="dialog.busy.value"
    :error="general"
    @submit="save"
    @close="emit('close')"
  >
    <UiInput
      v-model="name"
      :label="t('config.name.label')"
      :hint="t('shirase.components.component.nameHint')"
      required
      :error="nameError"
    />
    <UiInput
      v-model="description"
      :label="t('shirase.components.component.description')"
      :maxlength="300"
    />
    <UiSelect
      v-model="group"
      :label="t('shirase.components.component.group')"
      :options="groups"
    />
    <AudienceField
      v-if="group === ''"
      v-model="audience"
      :mode="mode"
      :widgets="catalog.widgets"
      :stored="stored"
      :error="audienceMessage"
    />
    <p
      v-else
      data-part="audience-sentence"
    >
      {{ t(`shirase.components.component.${isPublic ? 'seenWithGroupAndPage' : 'seenWithGroup'}`) }}
    </p>
    <p
      v-if="group === '' && isPublic"
      data-part="general-page"
    >
      {{ t('shirase.components.component.onGeneralPage') }}
    </p>
    <UiNotice
      v-if="widens"
      tone="warning"
      data-part="widens"
    >
      {{ t('shirase.components.component.widens') }}
    </UiNotice>
  </ConfigDialog>
</template>
