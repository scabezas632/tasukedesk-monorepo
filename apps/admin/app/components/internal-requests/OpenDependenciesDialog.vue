<script setup lang="ts">
import { ref, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiDialog from '../ui/UiDialog.vue';
import type { OpenDependencyLine } from '../../utils/internal-requests';

/**
 * The weak block of ADR-0110 §3 in the panel: a change of status to a `SOLVED` category (or to `CLOSED` from an open one) of a ticket with open requests to other products says which
 * ones are open, and goes ahead only once «Resolver de todas formas» is ticked. The API decides: it refuses without the confirmation (`TICKET_HAS_OPEN_DEPENDENCIES`), and the
 * parent repeats the change with `confirmOpenDependencies`. Presentational: it asks through `confirm` and `close`.
 */
const props = withDefaults(defineProps<{ open: boolean; number: string; status: string; dependencies: readonly OpenDependencyLine[]; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ confirm: []; close: [] }>();
const { t } = useI18n();

const accepted = ref(false);
watch(
  () => props.open,
  () => (accepted.value = false),
  { immediate: true },
);
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('internalRequests.resolve.title', { number, count: dependencies.length }, dependencies.length)"
    @close="emit('close')"
  >
    <div
      class="resolve"
      data-part="open-dependencies"
    >
      <p>{{ t('internalRequests.resolve.text', { status }) }}</p>
      <ul class="resolve__list">
        <li
          v-for="dependency in dependencies"
          :key="dependency.ticketId"
          data-part="open-dependency"
        >
          {{ dependency.productName ? t('internalRequests.resolve.item', { number: dependency.number, product: dependency.productName }) : dependency.number }}
        </li>
      </ul>
      <UiCheckbox
        v-model="accepted"
        :label="t('internalRequests.resolve.accept')"
      />
    </div>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="cancel-resolve"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        data-part="confirm-resolve"
        :disabled="!accepted"
        :busy="busy"
        @click="emit('confirm')"
      >
        {{ t('internalRequests.resolve.confirm', { status }) }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.resolve {
  display: grid;
  gap: var(--space-3);
}

.resolve p {
  margin: 0;
}

.resolve__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
}
</style>
