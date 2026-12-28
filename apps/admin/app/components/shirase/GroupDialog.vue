<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useCatalogDialog } from '../../composables/useServiceCatalog';
import type { SubmitCatalog } from '../../composables/useServiceCatalog';
import { problemMessageKey } from '../../utils/problem';
import { cleanName } from '../../utils/product-config';
import { addsWidgets, audienceError, audienceMode, audienceOf, audienceRequest } from '../../utils/service-catalog';
import type { AudienceError, CatalogGroup, CatalogWidget } from '../../utils/service-catalog';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import AudienceField from './AudienceField.vue';

/** ADR-0173 §3: a group of components, new or edited: its name and who finds out. Its public page is a setting of its own (§8), which it says while it is on. */
const props = defineProps<{ open: boolean; group?: CatalogGroup; widgets: readonly CatalogWidget[]; submit: SubmitCatalog }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();
const dialog = useCatalogDialog(props.submit);

const name = ref('');
const audience = ref(audienceOf());
const invalidName = ref<string>();
const invalidAudience = ref<AudienceError>();
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    name.value = props.group?.name ?? '';
    audience.value = audienceOf(props.group?.visibility);
    invalidName.value = undefined;
    invalidAudience.value = undefined;
    dialog.reset();
  },
  { immediate: true },
);
const mode = computed(() => audienceMode(props.widgets, props.group?.visibility));

// A refusal of the API is said beside the field it is about; the rest, under the form.
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
const NAME_CODES = ['COMPONENT_GROUP_NAME_TAKEN'];
const AUDIENCE_CODES = ['VISIBILITY_REQUIRED', 'WIDGET_NOT_AVAILABLE'];
const beside = (codes: readonly string[]): string | undefined => (dialog.code.value !== undefined && codes.includes(dialog.code.value) ? said(dialog.code.value) : undefined);
const nameError = computed(() => invalidName.value ?? beside(NAME_CODES));
const AUDIENCE_COPY = { CHOICE: 'shirase.components.audience.choose', WIDGET: 'shirase.components.audience.pickWidget' } as const;
const audienceMessage = computed(() => (invalidAudience.value === undefined ? beside(AUDIENCE_CODES) : t(AUDIENCE_COPY[invalidAudience.value])));
// Without the question on screen there is no field to say it beside.
const besideFields = computed(() => (mode.value === 'ASK' ? [...NAME_CODES, ...AUDIENCE_CODES] : NAME_CODES));
const general = computed(() => (dialog.code.value === undefined || besideFields.value.includes(dialog.code.value) ? undefined : dialog.code.value));
const adds = computed(() => props.group !== undefined && props.group.components.length > 0 && addsWidgets(props.group.visibility, audience.value));

async function save(): Promise<void> {
  const cleaned = cleanName(name.value);
  invalidName.value = cleaned.ok ? undefined : t(cleaned.reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong');
  invalidAudience.value = audienceError(mode.value, audience.value, props.group?.visibility);
  if (!cleaned.ok || invalidAudience.value !== undefined) return;
  const visibility = audienceRequest(mode.value, audience.value, props.group?.visibility);
  const done = await dialog.run(
    props.group === undefined
      ? { kind: 'group.add', body: { name: cleaned.value, ...(visibility === undefined ? {} : { visibility }) } }
      : { kind: 'group.change', id: props.group.id, body: { name: cleaned.value, visibility: visibility! } },
  );
  if (done) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(group === undefined ? 'shirase.components.group.newTitle' : 'shirase.components.editGroup')"
    :submit-label="group === undefined ? t('shirase.components.group.create') : t('common.save')"
    :busy="dialog.busy.value"
    :error="general"
    @submit="save"
    @close="emit('close')"
  >
    <UiInput
      v-model="name"
      :label="t('config.name.label')"
      :hint="t('shirase.components.group.nameHint')"
      required
      :error="nameError"
    />
    <AudienceField
      v-model="audience"
      :mode="mode"
      :widgets="widgets"
      :stored="group?.visibility"
      :error="audienceMessage"
    />
    <p
      v-if="group?.onStatusPage"
      data-part="status-page"
    >
      {{ t('shirase.components.group.onStatusPage') }}
    </p>
    <UiNotice
      v-if="adds"
      tone="warning"
      data-part="audience-adds"
    >
      {{ t('shirase.components.audience.adds') }}
    </UiNotice>
  </ConfigDialog>
</template>
