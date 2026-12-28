<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { problemMessageKey } from '../../../utils/problem';
import { cleanSlug, shownAddress } from '../../../utils/status-pages';
import type { StatusPageRow } from '../../../utils/status-pages';
import ConfigDialog from '../../config/ConfigDialog.vue';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';

/** ADR-0173 §8: what the address of a page ends in. Open while there is a `row`. */
const props = withDefaults(defineProps<{ row?: StatusPageRow; baseUrl: string; busy?: boolean; error?: string }>(), { row: undefined, busy: false, error: undefined });
const emit = defineEmits<{ save: [slug: string]; close: [] }>();
const { t, te } = useI18n();
const copy = (key: string, named: Record<string, unknown> = {}): string => t(`shirase.statusPage.address.${key}`, named);
const title = computed(() => (props.row?.name === null ? copy('generalTitle') : copy('title', { name: props.row?.name ?? '' })));

const typed = ref('');
const invalid = ref(false);
watch(
  () => props.row?.key,
  () => {
    typed.value = props.row?.page.slug ?? '';
    invalid.value = false;
  },
  { immediate: true },
);

// A refusal of the API that is about the address is said beside it; the rest, under the form.
const TAKEN = 'STATUS_PAGE_ADDRESS_TAKEN';
const INVALID = 'INVALID_STATUS_PAGE_DATA';
const beside = computed(() => {
  if (invalid.value || props.error === INVALID) return copy('invalid');
  return props.error === TAKEN ? t(problemMessageKey(TAKEN, (key) => te(key))) : undefined;
});

function save(): void {
  const slug = cleanSlug(typed.value);
  invalid.value = slug === undefined;
  if (slug !== undefined) emit('save', slug);
}
</script>

<template>
  <ConfigDialog
    :open="row !== undefined"
    :title="title"
    :submit-label="t('common.save')"
    :busy="busy"
    :error="beside === undefined ? error : undefined"
    @submit="save"
    @close="emit('close')"
  >
    <UiInput
      v-model="typed"
      :label="copy('label')"
      :prefix="shownAddress(baseUrl)"
      :hint="copy('hint')"
      :error="beside"
      :control-attrs="{ autocapitalize: 'none', spellcheck: 'false' }"
      required
    />
    <UiNotice
      v-if="row?.page.on"
      tone="info"
      silent
      data-part="kept"
    >
      {{ copy('kept') }}
    </UiNotice>
  </ConfigDialog>
</template>
