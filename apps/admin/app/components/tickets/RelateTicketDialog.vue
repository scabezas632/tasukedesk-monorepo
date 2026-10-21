<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { RelatedTicketStatusCategory } from '@tasuke/sdk';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';
import StatusSeal from './StatusSeal.vue';

/** A ticket the help desk may relate: its number, what it is about and its status, as the inbox lists it. */
export interface RelationCandidate {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly statusCategory: RelatedTicketStatusCategory;
  readonly statusName: string;
}

/**
 * «Relacionar con otro ticket» (ADR-0076 §1, §8): the help desk picks one ticket of the same product and help desk, among the newest ones or by its number. It explains that only direct
 * relations count and recommends relating every ticket of an outage to one main ticket. It only asks: the parent reads the candidates (`search`) and sends the request; a refusal is
 * said here in words (`errorKey`, a key of the catalog), with the choice kept.
 */
const props = withDefaults(
  defineProps<{ open: boolean; status: 'loading' | 'ready' | 'error'; candidates: readonly RelationCandidate[]; busy?: boolean; errorKey?: string }>(),
  { busy: false, errorKey: undefined },
);
const emit = defineEmits<{ submit: [ticketId: string]; search: [number: string]; close: [] }>();
const { t } = useI18n();
const name = useId();

const chosen = ref('');
const number = ref('');
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    chosen.value = '';
    number.value = '';
  },
  { immediate: true },
);
// A choice that is no longer offered (another search) is dropped, so the dialog never relates a ticket the agent cannot see.
watch(
  () => props.candidates,
  (candidates) => {
    if (!candidates.some((candidate) => candidate.id === chosen.value)) chosen.value = '';
  },
);

const complete = computed(() => props.status === 'ready' && chosen.value !== '');

function submit(): void {
  if (complete.value) emit('submit', chosen.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('tickets.related.relate.title')"
    :submit-label="t('tickets.related.relate.submit')"
    :busy="busy"
    :disabled="!complete"
    @submit="submit"
    @close="emit('close')"
  >
    <p
      class="relate__guidance"
      data-part="relate-guidance"
    >
      {{ t('tickets.related.relate.guidance') }}
    </p>
    <div
      class="relate__search"
      data-part="relate-number"
    >
      <UiInput
        v-model="number"
        :label="t('tickets.related.relate.number')"
        :hint="t('tickets.related.relate.numberHint')"
        autocomplete="off"
        @keydown.enter.prevent="emit('search', number)"
      />
      <UiButton
        variant="secondary"
        class="relate__find"
        data-part="relate-find"
        @click="emit('search', number)"
      >
        {{ t('tickets.related.relate.find') }}
      </UiButton>
    </div>
    <UiState
      v-if="status === 'loading'"
      kind="loading"
      :title="t('tickets.related.relate.loading')"
    />
    <UiState
      v-else-if="status === 'error'"
      kind="error"
    />
    <p
      v-else-if="candidates.length === 0"
      class="relate__none"
      data-part="no-candidates"
    >
      {{ t('tickets.related.relate.none') }}
    </p>
    <fieldset
      v-else
      class="relate__choices"
    >
      <legend class="relate__legend">
        {{ t('tickets.related.relate.candidates') }}
      </legend>
      <label
        v-for="candidate in candidates"
        :key="candidate.id"
        class="relate__choice"
        data-part="relate-candidate"
      >
        <input
          v-model="chosen"
          type="radio"
          :name="name"
          :value="candidate.id"
        >
        <span class="relate__number">{{ candidate.number }}</span>
        <span class="relate__subject">{{ candidate.subject ?? t('tickets.related.noSubject') }}</span>
        <StatusSeal
          :category="candidate.statusCategory"
          :name="candidate.statusName"
        />
      </label>
    </fieldset>
    <p
      v-if="errorKey"
      class="relate__error"
      role="alert"
      data-part="relate-error"
    >
      {{ t(errorKey) }}
    </p>
  </ConfigDialog>
</template>

<style scoped>
.relate__guidance {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.relate__search {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2);
}

.relate__search > :first-child {
  flex: 1 1 12rem;
}

.relate__find {
  flex: none;
}

.relate__none {
  margin: 0;
}

.relate__choices {
  display: grid;
  gap: var(--space-1);
  max-height: 18rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 0;
}

.relate__legend {
  margin-block-end: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

/* One row per ticket: a 44 px target with the number, the subject (the part that gives way) and the seal of its status. */
.relate__choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding-inline: var(--space-2);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.relate__choice:hover {
  background: var(--color-surface-sunken);
}

.relate__number {
  flex: none;
  font-weight: 700;
}

.relate__subject {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-ink-muted);
}

/* A refusal: the red error ground and words, never color alone (as the configuration dialogs say theirs). */
.relate__error {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
