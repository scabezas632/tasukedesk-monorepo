<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { MoveTicketToProductRequest } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import { targetTopicChoices } from '../../utils/internal-requests';
import { moveErrorKey } from '../../utils/ticket-move';
import type { MoveDestination, MoveNoteChoice } from '../../utils/ticket-move';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';

/**
 * «Mover a otro producto» (ADR-0095 section 9): the agent chooses the destination product, maybe one of its active topics, writes the reason (an internal note on both tickets)
 * and checks the internal notes to carry, none checked when it opens (product decision, 2026-11-14). It says what happens first: this ticket is discarded, another one opens
 * with a new number, and the agent may not be able to open it. It only asks: the parent moves the ticket, and when the API refuses its words are said here, with what was typed kept.
 * The destinations come in as props, whatever reads them.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    number: string;
    destinations: readonly MoveDestination[];
    status: 'loading' | 'ready' | 'error';
    notes: readonly MoveNoteChoice[];
    busy?: boolean;
    refusal?: { code: string; reason?: string };
    /** ADR-0116 §13: the ticket entered through a portal, so the destinations are the products of that portal only; the dialog says so, never naming it. */
    groupRestricted?: boolean;
  }>(),
  { busy: false, refusal: undefined, groupRestricted: false },
);
const emit = defineEmits<{ submit: [request: MoveTicketToProductRequest]; close: []; retry: [] }>();
const { t, te, locale } = useI18n();
/** Why the API refused the move: by its reason when it is `TICKET_NOT_MOVABLE` (ADR-0095 section 2), by its code otherwise. */
const refusalText = computed(() => (props.refusal === undefined ? undefined : t(moveErrorKey(props.refusal.code, props.refusal.reason, (key) => te(key)))));

const productId = ref('');
const topicId = ref('');
const reason = ref('');
const carried = ref<string[]>([]);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    productId.value = '';
    topicId.value = '';
    reason.value = '';
    carried.value = [];
  },
  { immediate: true },
);
watch(productId, () => (topicId.value = ''));

const destination = computed(() => props.destinations.find((candidate) => candidate.id === productId.value));
const productOptions = computed(() => props.destinations.map((candidate) => ({ value: candidate.id, label: candidate.name })));
const topicOptions = computed(() => (destination.value === undefined ? [] : [{ value: '', label: t('tickets.move.noTopic') }, ...targetTopicChoices(destination.value, t('common.pathSeparator'))]));
const complete = computed(() => destination.value !== undefined && reason.value.trim() !== '');

const noteLabel = (note: MoveNoteChoice): string => t('tickets.move.noteLabel', { author: note.author ?? t('tickets.move.unknownAuthor'), date: formatDateTime(note.createdAt, locale.value), excerpt: note.excerpt });
function toggle(noteId: string, checked: boolean): void {
  carried.value = checked ? [...carried.value, noteId] : carried.value.filter((id) => id !== noteId);
}

function submit(): void {
  if (!complete.value) return;
  // The notes in the order of the ticket, whatever order they were checked in.
  const noteIds = props.notes.filter((note) => carried.value.includes(note.id)).map((note) => note.id);
  emit('submit', {
    productId: productId.value,
    reason: reason.value.trim(),
    ...(topicId.value === '' ? {} : { topicId: topicId.value }),
    ...(noteIds.length === 0 ? {} : { noteIds }),
  });
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('tickets.move.title', { number })"
    :submit-label="t('tickets.move.submit')"
    :busy="busy"
    :disabled="!complete"
    @submit="submit"
    @close="emit('close')"
  >
    <p
      class="move__warning"
      data-part="move-warning"
    >
      {{ t('tickets.move.warning') }}
    </p>
    <p
      v-if="groupRestricted"
      class="move__group-note"
      data-part="move-group-note"
    >
      {{ t('tickets.move.groupNote') }}
    </p>
    <UiState
      v-if="status === 'loading'"
      kind="loading"
      :title="t('tickets.move.loading')"
    />
    <UiState
      v-else-if="status === 'error'"
      kind="error"
      code="UNKNOWN"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="move-retry"
          @click="emit('retry')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <p
      v-else-if="destinations.length === 0"
      data-part="move-no-destinations"
    >
      {{ t('tickets.move.noDestinations') }}
    </p>
    <template v-else>
      <UiSelect
        id="move-product"
        v-model="productId"
        :label="t('tickets.move.product')"
        :options="productOptions"
        :placeholder="t('tickets.move.chooseProduct')"
      />
      <UiSelect
        v-if="destination && destination.topics.length > 0"
        id="move-topic"
        v-model="topicId"
        :label="t('tickets.move.topic')"
        :options="topicOptions"
      />
      <UiInput
        v-model="reason"
        :label="t('tickets.move.reason')"
        :hint="t('tickets.move.reasonHelp')"
        :rows="3"
        :maxlength="2000"
        multiline
        required
      />
      <fieldset
        class="move__notes"
        data-part="move-notes"
      >
        <legend class="move__legend">
          {{ t('tickets.move.notes') }}
        </legend>
        <p class="move__help">
          {{ t('tickets.move.notesHelp') }}
        </p>
        <p
          v-if="notes.length === 0"
          data-part="move-no-notes"
        >
          {{ t('tickets.move.noNotes') }}
        </p>
        <UiCheckbox
          v-for="note in notes"
          :key="note.id"
          :label="noteLabel(note)"
          :value="note.id"
          :model-value="carried.includes(note.id)"
          @update:model-value="toggle(note.id, $event)"
        />
      </fieldset>
    </template>
    <UiNotice
      v-if="refusalText !== undefined"
      tone="error"
      data-part="move-error"
    >
      {{ refusalText }}
    </UiNotice>
  </ConfigDialog>
</template>

<style scoped>
.move__warning,
.move__group-note {
  margin: 0;
}

.move__notes {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}

.move__legend {
  padding: 0;
  font-weight: 600;
}

.move__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
