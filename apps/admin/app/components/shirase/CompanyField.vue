<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import type { BulletinCompany } from '@tasuke/sdk';
import ChoiceField from './ChoiceField.vue';
import CompanyPicker from './CompanyPicker.vue';

/** ADR-0173 §2: whether a bulletin is for every company or only for some, inside the widgets that show it. `named`: the ones it already has, with their names. */
defineProps<{ named?: readonly BulletinCompany[] | null; error?: string | undefined }>();
const model = defineModel<string[] | null>({ required: true });
const { t } = useI18n();

const options = computed(() => [
  { value: 'ALL', label: t('shirase.bulletins.companies.all') },
  { value: 'SOME', label: t('shirase.bulletins.companies.some') },
]);
/** Those chosen before going to all, for who comes back. */
const left = shallowRef<string[]>([]);
function choose(value: string): void {
  if (value === 'ALL') left.value = model.value ?? [];
  model.value = value === 'ALL' ? null : left.value;
}
</script>

<template>
  <ChoiceField
    :legend="t('shirase.bulletins.editor.companies.question')"
    :options="options"
    :model-value="model === null ? 'ALL' : 'SOME'"
    :error="error"
    data-part="companies"
    @update:model-value="choose"
  >
    <template #SOME>
      <CompanyPicker
        v-if="model !== null"
        v-model="model"
        :named="named ?? []"
      />
    </template>
  </ChoiceField>
</template>
