<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import type { PickerOption } from '../../utils/composer-picker';
import UiIcon from '../ui/UiIcon.vue';

/**
 * What a composer can insert in its text, chosen from a list (presentational): a search field, which is a combobox over the list, and the keys that go through it. The slot `filters` is
 * beside the field. Without `search` it has no field of its own: the text keeps the focus, the composer passes its keys to `onKey()` and points at the active option with the id that
 * `highlight` gives. `name` is that of its parts: `<name>-picker` and `<name>-option`. With `popover` it floats over what is under it, with a search picture in its field.
 */
const props = defineProps<{
  name: string;
  label: string;
  searchLabel: string;
  resultsLabel: string;
  keys: string;
  options: readonly PickerOption[];
  /** What is going on, or that there is nothing to choose. */
  status?: string;
  error?: string;
  busy?: boolean;
  listId?: string;
  popover?: boolean;
}>();
const search = defineModel<string>('search');
const emit = defineEmits<{ choose: [id: string]; close: []; highlight: [optionId: string | undefined] }>();

const generated = useId();
const list = computed(() => props.listId ?? `${generated}-list`);
const optionId = (index: number): string => `${list.value}-${index}`;
const searchField = useTemplateRef<HTMLInputElement>('search');

const opening = (): number => Math.max(0, props.options.findIndex((option) => option.avoid !== true));
const active = ref(opening());
watch(
  () => props.options,
  () => (active.value = opening()),
);
/** The options in runs of one group, each with its place in the whole list: the arrows go through all of them. */
const sections = computed(() => {
  const runs: { group: string | undefined; options: { option: PickerOption; index: number }[] }[] = [];
  props.options.forEach((option, index) => {
    const last = runs.at(-1);
    if (last !== undefined && last.group === option.group) last.options.push({ option, index });
    else runs.push({ group: option.group, options: [{ option, index }] });
  });
  return runs;
});
const activeId = computed(() => (props.options.length === 0 ? undefined : optionId(active.value)));
watch(activeId, (id) => emit('highlight', id), { immediate: true });

function scrollToActive(): void {
  void nextTick(() => document.getElementById(optionId(active.value))?.scrollIntoView?.({ block: 'nearest' }));
}

/** The arrows move through the list, Enter chooses the active option, Escape closes the picker. `true` when the key was the picker's (the composer then ignores it). */
function onKey(event: KeyboardEvent): boolean {
  const count = props.options.length;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation(); // a dialog around the composer must not close with it
    emit('close');
    return true;
  }
  const chosen = props.options[active.value];
  if (chosen === undefined) return false; // nothing to choose: Enter stays a line break
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count;
    scrollToActive();
    return true;
  }
  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    event.preventDefault();
    emit('choose', chosen.id);
    return true;
  }
  return false;
}

/** Its own search field sits in the composer's form: Enter there chooses an option or does nothing, never submits the reply or the note. */
function onSearchKey(event: KeyboardEvent): void {
  if (!onKey(event) && event.key === 'Enter') event.preventDefault();
}

const root = useTemplateRef<HTMLElement>('root');
onMounted(() => {
  searchField.value?.focus();
  if (props.popover) root.value?.scrollIntoView?.({ block: 'nearest' }); // it opens below the foot of the pane
});
/** A click on a heading or the foot keeps the focus in the popover, where Escape still closes it. */
function onPopoverKey(event: KeyboardEvent): void {
  if (props.popover && event.key === 'Escape') onKey(event);
}
defineExpose({ onKey });
</script>

<template>
  <div
    ref="root"
    class="picker"
    :class="{ 'picker--popover': popover }"
    :tabindex="popover ? -1 : undefined"
    @keydown="onPopoverKey"
    :data-part="`${name}-picker`"
    role="group"
    :aria-label="label"
  >
    <div class="picker__filters">
      <UiIcon
        v-if="popover"
        class="picker__glass"
        name="search"
        :size="18"
      />
      <input
        v-if="search !== undefined"
        ref="search"
        v-model="search"
        class="picker__search"
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        maxlength="200"
        :aria-label="searchLabel"
        :placeholder="searchLabel"
        :aria-controls="list"
        :aria-activedescendant="activeId"
        @keydown="onSearchKey"
      >
      <slot name="filters" />
    </div>
    <p
      v-if="error"
      class="picker__error"
      role="alert"
    >
      {{ error }}
    </p>
    <p
      v-else-if="status"
      class="picker__status"
      role="status"
      data-part="picker-status"
    >
      {{ status }}
    </p>
    <ul
      :id="list"
      class="picker__list"
      role="listbox"
      :aria-label="resultsLabel"
      :aria-busy="busy ? 'true' : undefined"
    >
      <li
        v-for="(section, at) in sections"
        :key="at"
        :role="section.group === undefined ? 'none' : 'group'"
        :aria-label="section.group"
      >
        <span
          v-if="section.group !== undefined"
          class="picker__group"
          aria-hidden="true"
        >{{ section.group }}</span>
        <ul
          class="picker__options"
          role="none"
        >
          <li
            v-for="{ option, index } in section.options"
            :id="optionId(index)"
            :key="option.id"
            class="picker__option"
            role="option"
            :aria-selected="index === active ? 'true' : 'false'"
            :data-part="`${name}-option`"
            @mousedown.prevent
            @mousemove="active = index"
            @click="emit('choose', option.id)"
          >
            <span class="picker__head">
              <span
                class="picker__title"
                data-part="title"
              >{{ option.title }}</span>
              <span
                v-if="option.code"
                class="picker__code"
              >{{ option.code }}</span>
            </span>
            <span
              v-if="option.text"
              class="picker__text"
            >{{ option.text }}</span>
            <span
              v-if="option.mark"
              class="picker__mark"
              data-part="mark"
            >
              <UiIcon
                v-if="option.mark.icon"
                :class="`picker__icon--${option.mark.tone}`"
                :name="option.mark.icon"
                :size="16"
              />
              {{ option.mark.text }}
            </span>
            <span
              v-if="option.facts.length > 0"
              class="picker__facts"
            >
              <span
                v-for="fact in option.facts"
                :key="fact"
              >{{ fact }}</span>
            </span>
          </li>
        </ul>
      </li>
    </ul>
    <p class="picker__keys">
      {{ keys }}
    </p>
  </div>
</template>

<style scoped>
.picker {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--color-surface);
  color: var(--color-ink);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.picker__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-2);
}

.picker__search {
  flex: 1 1 14rem;
  min-width: 0;
  min-height: var(--tap);
  padding: var(--space-1) var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.picker__list {
  display: grid;
  max-height: 16rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.picker__options {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.picker__group {
  display: block;
  padding: var(--space-2) var(--space-2) var(--space-1);
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.picker__mark {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
}

.picker__icon--warning {
  color: var(--color-warning-line);
}

.picker__icon--success {
  color: var(--color-success-line);
}

.picker__option {
  display: grid;
  gap: 2px;
  padding: var(--space-2);
  cursor: pointer;
  border-radius: var(--radius-sm);
}

.picker__option[aria-selected='true'] {
  background: var(--color-surface-sunken);
  outline: 2px solid var(--color-line-strong);
  outline-offset: -2px;
}

.picker__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.picker__title {
  overflow-wrap: anywhere;
  font-size: var(--text-sm);
  font-weight: 600;
}

.picker__code,
.picker__text,
.picker__facts,
.picker__keys,
.picker__status {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.picker__text {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.picker__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
}

.picker__error {
  font-size: var(--text-xs);
  font-weight: 700;
}

/* The popover: on the pop layer, never taller than the pane allows; the list scrolls, the field and the keys stay. */
.picker--popover {
  display: flex;
  flex-direction: column;
  max-height: min(30rem, 60vh);
  background: var(--color-surface-pop);
  border-color: var(--color-line);
  box-shadow: var(--shadow-pop);
}

.picker--popover .picker__filters {
  position: relative;
  flex: none;
}

.picker__glass {
  position: absolute;
  inset-block-start: calc((var(--tap) - 18px) / 2);
  inset-inline-start: var(--space-3);
  color: var(--color-ink-muted);
  pointer-events: none;
}

.picker--popover .picker__search {
  padding-inline-start: calc(var(--space-6) + var(--space-2));
}

.picker--popover .picker__list {
  flex: 1 1 auto;
  align-content: start;
  min-height: 0;
  max-height: none;
}

.picker--popover .picker__option {
  align-content: center;
  min-height: var(--tap);
}

.picker--popover .picker__title {
  font-weight: 500;
}

.picker--popover .picker__keys {
  flex: none;
  margin: 0 calc(-1 * var(--space-2));
  padding: var(--space-2) var(--space-3) 0;
  border-top: 1px solid var(--color-line);
}
</style>
