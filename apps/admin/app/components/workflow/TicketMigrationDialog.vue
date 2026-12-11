<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Status, WorkflowVersion } from '@tasuke/sdk';
import { problemMessageKey } from '../../utils/problem';
import type { MigrationPreview, StartMigrationRequest, StatusMapping } from '../../utils/ticket-migration-view';
import { categoryChangeCount, destinationOptions, isMappingComplete, startRequestOf } from '../../utils/ticket-migration-view';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0142 section 4: the offer to pass the tickets of older versions to the current one. It says how many there are, asks for a destination for each status that has no way out in the
 * current version, and warns how many tickets change category (their SLA and what the customer sees can change). It only emits: `confirm` with the request to start, `dismiss` for «Ahora no».
 * Nothing is kept between openings.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    preview: MigrationPreview;
    /** The statuses of the product, archived ones included: the origins may be archived. */
    statuses: readonly Status[];
    /** The current version, whose steps decide which statuses can take tickets. */
    version: Pick<WorkflowVersion, 'transitions'>;
    busy?: boolean;
    /** The code of the problem the API answered, said in words next to the choices. */
    error?: string;
  }>(),
  { busy: false, error: undefined },
);
const emit = defineEmits<{ confirm: [request: StartMigrationRequest]; dismiss: [] }>();
const { t, te } = useI18n();

const mapping = ref<Record<string, string>>({});
watch(
  () => props.open,
  (open) => {
    if (open) mapping.value = {};
  },
);

const nameOf = (id: string): string => props.statuses.find((status) => status.id === id)?.name ?? '—';
const entries = computed(() =>
  props.preview.statusesToMap.map((entry) => ({
    ...entry,
    label: t('config.workflow.migration.statusLabel', { status: nameOf(entry.statusId), count: entry.ticketCount }, entry.ticketCount),
    options: destinationOptions(entry.category, props.statuses, props.version).map((status) => ({ value: status.id, label: `${status.name} (${t(`tickets.category.${status.category}`)})` })),
  })),
);
const complete = computed(() => isMappingComplete(props.preview, mapping.value as StatusMapping));
const changing = computed(() => categoryChangeCount(props.preview, mapping.value as StatusMapping, props.statuses));

function confirm(): void {
  if (props.busy || !complete.value) return;
  emit('confirm', startRequestOf(props.preview, mapping.value as StatusMapping));
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('config.workflow.migration.title', { version: preview.toVersion })"
    @close="emit('dismiss')"
  >
    <div class="migration">
      <p data-part="count">
        {{ t('config.workflow.migration.pending', { count: preview.ticketCount }, preview.ticketCount) }}
      </p>
      <template v-if="entries.length > 0">
        <p>{{ t('config.workflow.migration.mapHint', { version: preview.toVersion }) }}</p>
        <UiSelect
          v-for="entry in entries"
          :key="entry.statusId"
          :model-value="mapping[entry.statusId] ?? ''"
          data-part="destination"
          :data-status="entry.statusId"
          :label="entry.label"
          :placeholder="t('config.workflow.migration.choose')"
          :options="entry.options"
          @update:model-value="(value) => (mapping[entry.statusId] = value)"
        />
      </template>
      <UiNotice
        v-if="changing > 0"
        tone="warning"
        data-part="category-change"
      >
        {{ t('config.workflow.migration.categoryChange', { count: changing }, changing) }}
      </UiNotice>
      <UiNotice
        v-if="error"
        tone="error"
        data-part="error"
      >
        {{ t(problemMessageKey(error, (key) => te(key))) }}
      </UiNotice>
    </div>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="dismiss"
        @click="emit('dismiss')"
      >
        {{ t('config.workflow.migration.dismiss') }}
      </UiButton>
      <UiButton
        data-part="confirm"
        :busy="busy"
        :disabled="!complete"
        @click="confirm"
      >
        {{ t('config.workflow.migration.confirm') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.migration {
  display: grid;
  gap: var(--space-3);
}
</style>
