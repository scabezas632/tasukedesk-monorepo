<script setup lang="ts">
import UiIcon from './UiIcon.vue';

/**
 * A chip: a small fact in a list (a domain, a role, a scope, an active filter) and, when it has them, the actions on it. Each action is a button named for what it does to THIS chip
 * (`removeLabel`: "Quitar el dominio acme.test"), never a bare cross: the picture is decorative and the name is the label. The edit action comes before the remove action. The attributes of
 * whoever uses it (a `data-part`, a class) stay on the list item, and `editPart` / `removePart` name the parts of the buttons. A chip is a list item: use it inside a `<ul>`.
 */
const props = withDefaults(defineProps<{ removeLabel?: string; editLabel?: string; disabled?: boolean; removePart?: string; editPart?: string }>(), {
  removeLabel: undefined,
  editLabel: undefined,
  disabled: false,
  removePart: 'chip-remove',
  editPart: 'chip-edit',
});
const emit = defineEmits<{ remove: []; edit: [] }>();
</script>

<template>
  <li
    class="chip"
    :class="{ 'chip--plain': removeLabel === undefined && editLabel === undefined }"
  >
    <span class="chip__label"><slot /></span>
    <button
      v-if="editLabel !== undefined"
      class="chip__action"
      type="button"
      :data-part="editPart"
      :aria-label="editLabel"
      :disabled="props.disabled || undefined"
      @click="emit('edit')"
    >
      <UiIcon
        name="edit"
        :size="16"
      />
    </button>
    <button
      v-if="removeLabel !== undefined"
      class="chip__action"
      type="button"
      :data-part="removePart"
      :aria-label="removeLabel"
      :disabled="props.disabled || undefined"
      @click="emit('remove')"
    >
      <UiIcon
        name="x"
        :size="14"
      />
    </button>
  </li>
</template>

<style scoped>
.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.75rem;
  padding: 0 0 0 var(--space-2);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.chip--plain {
  padding: 0 var(--space-2);
}

.chip__action {
  display: grid;
  place-items: center;
  min-width: 1.75rem;
  min-height: 1.75rem;
  padding: 0;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.chip__action:hover:not(:disabled) {
  color: var(--color-ink);
  background: var(--color-line);
}

.chip__action:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
