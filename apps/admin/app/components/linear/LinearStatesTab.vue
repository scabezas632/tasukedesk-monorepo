<script setup lang="ts">
import { computed } from 'vue';
import type { LinearWorkflowState, Status } from '@tasuke/sdk';
import type { LinearLinkDraft } from '../../utils/linear';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The «Estados» tab of a product's Linear link (ADR-0124 §6), presentational: two tables, Linear → Tasuke (each workflow state of the team, in Linear's order) and Tasuke → Linear (each
 * active status of the product, with its category), each row a select whose first choice is «No sincronizar». A state or a status without a pair does not sync; Tasuke's rules still decide.
 */
const props = defineProps<{ draft: LinearLinkDraft; states: readonly LinearWorkflowState[]; statuses: readonly Status[]; busy: boolean }>();
const emit = defineEmits<{ update: [draft: LinearLinkDraft]; save: [] }>();
const { t } = useI18n();

const ordered = computed(() => [...props.states].sort((a, b) => a.position - b.position));
const active = computed(() => props.statuses.filter((status) => !status.archived));
const statusOptions = computed(() => active.value.map((status) => ({ value: status.id, label: status.name })));
const stateOptions = computed(() => ordered.value.map((state) => ({ value: state.id, label: state.name })));

const setFrom = (stateId: string, statusId: string): void => emit('update', { ...props.draft, fromLinear: { ...props.draft.fromLinear, [stateId]: statusId } });
const setTo = (statusId: string, stateId: string): void => emit('update', { ...props.draft, toLinear: { ...props.draft.toLinear, [statusId]: stateId } });
</script>

<template>
  <form
    class="linear-states"
    novalidate
    @submit.prevent="emit('save')"
  >
    <p class="linear-states__intro">
      {{ t('linear.states.intro') }}
    </p>
    <section
      class="linear-states__table"
      aria-labelledby="linear-from-linear"
      data-part="linear-from-linear"
    >
      <h2 id="linear-from-linear">
        {{ t('linear.states.fromLinear') }}
      </h2>
      <table class="cfg-table">
        <thead>
          <tr>
            <th scope="col">
              {{ t('linear.states.linearState') }}
            </th>
            <th scope="col">
              {{ t('linear.states.tasukeStatus') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="state in ordered"
            :key="state.id"
            :data-state="state.id"
          >
            <th scope="row">
              {{ state.name }}
            </th>
            <td>
              <UiSelect
                compact
                hide-label
                :label="t('linear.states.tasukeFor', { state: state.name })"
                :model-value="draft.fromLinear[state.id] ?? ''"
                :options="statusOptions"
                :placeholder="t('linear.states.noSync')"
                @update:model-value="(statusId) => setFrom(state.id, statusId)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </section>
    <section
      class="linear-states__table"
      aria-labelledby="linear-to-linear"
      data-part="linear-to-linear"
    >
      <h2 id="linear-to-linear">
        {{ t('linear.states.toLinear') }}
      </h2>
      <table class="cfg-table">
        <thead>
          <tr>
            <th scope="col">
              {{ t('linear.states.tasukeStatus') }}
            </th>
            <th scope="col">
              {{ t('linear.states.category') }}
            </th>
            <th scope="col">
              {{ t('linear.states.linearState') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="status in active"
            :key="status.id"
            :data-status="status.id"
          >
            <th scope="row">
              {{ status.name }}
            </th>
            <td>{{ t(`tickets.category.${status.category}`) }}</td>
            <td>
              <UiSelect
                compact
                hide-label
                :label="t('linear.states.linearFor', { status: status.name })"
                :model-value="draft.toLinear[status.id] ?? ''"
                :options="stateOptions"
                :placeholder="t('linear.states.noSync')"
                @update:model-value="(stateId) => setTo(status.id, stateId)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </section>
    <div class="cfg-card__foot">
      <UiButton
        type="submit"
        data-part="linear-save-states"
        :busy="busy"
      >
        {{ t('linear.states.save') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.linear-states {
  display: grid;
  gap: var(--space-5);
}

.linear-states__intro {
  margin: 0;
  color: var(--color-ink-muted);
}

.linear-states__table {
  display: grid;
  gap: var(--space-2);
  overflow-x: auto;
}

.linear-states__table h2 {
  margin: 0;
  font-size: var(--text-md);
}
</style>
