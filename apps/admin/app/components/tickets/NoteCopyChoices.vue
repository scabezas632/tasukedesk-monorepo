<script setup lang="ts">
import { formatDateTime } from '../../utils/format';
import type { MoveNoteChoice } from '../../utils/ticket-move';
import UiCheckbox from '../ui/UiCheckbox.vue';

/**
 * The internal notes of this ticket an agent may copy into a new one (ADR-0095 section 4, ADR-0125 §1): a move to another product and a request to another product offer the
 * same list, with the same warning (the other product's team reads them: they should not name escalations or teams of this product). `modelValue` holds the checked ids, in the
 * order they were checked; the dialog sends them in the order of the ticket.
 */
const props = defineProps<{ notes: readonly MoveNoteChoice[]; modelValue: readonly string[] }>();
const emit = defineEmits<{ 'update:modelValue': [noteIds: string[]] }>();
const { t, locale } = useI18n();

const noteLabel = (note: MoveNoteChoice): string => t('tickets.move.noteLabel', { author: note.author ?? t('tickets.move.unknownAuthor'), date: formatDateTime(note.createdAt, locale.value), excerpt: note.excerpt });
function toggle(noteId: string, checked: boolean): void {
  emit('update:modelValue', checked ? [...props.modelValue, noteId] : props.modelValue.filter((id) => id !== noteId));
}
</script>

<template>
  <fieldset
    class="note-copy"
    data-part="move-notes"
  >
    <legend class="note-copy__legend">
      {{ t('tickets.move.notes') }}
    </legend>
    <p class="note-copy__help">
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
      :model-value="modelValue.includes(note.id)"
      @update:model-value="toggle(note.id, $event)"
    />
  </fieldset>
</template>

<style scoped>
.note-copy {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}

.note-copy__legend {
  padding: 0;
  font-weight: 600;
}

.note-copy__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
