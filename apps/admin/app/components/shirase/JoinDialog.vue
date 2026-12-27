<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import BulletinChoice from './BulletinChoice.vue';

/**
 * ADR-0173 §6: chooses the incident that takes in the alerts of one or more drafts, one that customers see or one that somebody writes, and says what that changes: of a published one,
 * nothing until a person adds the components that it is suggested. `drafts`: those that go, or none while it is closed. `refusal`: why the last one asked was not done, in words.
 */
const props = defineProps<{ drafts: readonly BulletinSummary[]; incidents: readonly BulletinSummary[]; now: number; busy: boolean; refusal: string | undefined }>();
const emit = defineEmits<{ submit: [incidentId: string]; close: [] }>();
const { t } = useI18n();
const name = useId();

const open = computed(() => props.drafts.length > 0);
const picked = ref('');
watch(open, () => {
  picked.value = '';
});
/** One that is over meanwhile is not chosen any more. */
const chosen = computed(() => props.incidents.find(({ id }) => id === picked.value));
const effect = computed(() => {
  if (chosen.value === undefined) return undefined;
  const said = t(`shirase.bulletins.join.into.${chosen.value.publishedAt === null ? 'draft' : 'published'}`);
  return props.drafts.every(({ untouched }) => untouched) ? said : `${said} ${t('shirase.bulletins.join.into.lost', props.drafts.length)}`;
});

function submit(): void {
  if (chosen.value !== undefined) emit('submit', chosen.value.id);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('shirase.bulletins.join.add')"
    :submit-label="t('shirase.bulletins.join.into.submit')"
    :busy="busy"
    :disabled="chosen === undefined"
    @submit="submit"
    @close="$emit('close')"
  >
    <template v-if="open">
      <p>{{ t('shirase.bulletins.join.into.intro', { count: drafts.length }, drafts.length) }}</p>
      <p
        v-if="incidents.length === 0"
        class="cfg-muted"
      >
        {{ t('shirase.bulletins.join.into.none') }}
      </p>
      <fieldset
        v-else
        class="into"
      >
        <legend class="sr-only">
          {{ t('shirase.bulletins.join.into.list') }}
        </legend>
        <BulletinChoice
          v-for="incident in incidents"
          :key="incident.id"
          v-model="picked"
          :bulletin="incident"
          :name="name"
          :now="now"
        />
      </fieldset>
      <UiNotice
        v-if="effect"
        tone="fact"
        data-part="join-effect"
      >
        {{ effect }}
      </UiNotice>
      <UiNotice
        v-if="refusal"
        tone="error"
        data-part="join-refusal"
      >
        {{ refusal }}
      </UiNotice>
    </template>
  </ConfigDialog>
</template>

<style scoped>
.into {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}
</style>
