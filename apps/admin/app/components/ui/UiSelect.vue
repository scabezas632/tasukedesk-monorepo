<script setup lang="ts">
import { computed, h, nextTick, onUpdated, useId, useTemplateRef } from 'vue';
import type { FunctionalComponent } from 'vue';
import type { SelectMark } from '../../utils/select-marks';
import UiSelectMark from './UiSelectMark.vue';

/**
 * A native select under a label, whose open list belongs to the panel where the browser lets it (`appearance: base-select`, with a mouse): a white floating list, and a `mark` beside the word of an option. It
 * stays a real select: without that support (Firefox) and on a touch screen, where the phone's own picker stays, the list is the system's, with the words alone. With a `placeholder` the first option is the empty one ("All"). An option can be `disabled`: shown, not chosen. Neighbouring options with the same `group` are listed under its name. `describedBy` ties the select to the
 * id of a text that explains it (why an option is disabled, for instance). A `controlled` select always shows `modelValue`: a choice is asked for, and the select goes back to what
 * the model says until the model changes (a status that moves only when the API says so). A `hint` and an `error` are sentences under the control, in that order and tied to it, as in `UiInput`.
 */
const props = withDefaults(
  defineProps<{ label: string; modelValue: string; options: ReadonlyArray<{ value: string; label: string; disabled?: boolean; mark?: SelectMark | undefined; group?: string | undefined }>; placeholder?: string; compact?: boolean; id?: string; hideLabel?: boolean; disabled?: boolean; describedBy?: string; controlled?: boolean; hint?: string; error?: string }>(),
  { placeholder: undefined, compact: false, id: undefined, hideLabel: false, disabled: false, describedBy: undefined, controlled: false, hint: undefined, error: undefined },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const generated = useId();
const id = computed(() => props.id ?? generated);
const errorId = computed(() => `${id.value}-error`);
const hintId = computed(() => `${id.value}-hint`);
const descriptions = computed(() => [props.error ? errorId.value : '', props.hint ? hintId.value : '', props.describedBy ?? ''].filter(Boolean).join(' ') || undefined);
/** Only a mark needs the button that mirrors the chosen option; with words alone the browser shows them itself, and the select holds no other button. */
const marked = computed(() => props.options.some((option) => option.mark !== undefined));

/** The options in the order they came, the neighbours that name the same `group` together under its name. */
const sections = computed(() => {
  const list: Array<{ group: string | undefined; options: (typeof props.options)[number][] }> = [];
  for (const option of props.options) {
    const last = list.at(-1);
    if (last !== undefined && last.group === option.group) last.options.push(option);
    else list.push({ group: option.group, options: [option] });
  }
  return list;
});

const OptionGroup: FunctionalComponent<{ name: string | undefined }> = ({ name }, { slots }) => (name === undefined ? slots.default?.() : h('optgroup', { label: name, class: 'field__group' }, slots.default?.()));
OptionGroup.props = ['name'];

const control = useTemplateRef<HTMLSelectElement>('control');
/** The browser mirrors the chosen option when the choice changes, not when its words do (a change of language, a renamed status): the closed select must not keep the old ones. */
onUpdated(() => {
  const chosen = control.value?.querySelector('selectedcontent');
  const option = control.value?.selectedOptions[0];
  if (chosen != null && option !== undefined) chosen.replaceChildren(...option.cloneNode(true).childNodes);
});

async function onChange(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  emit('update:modelValue', select.value);
  if (!props.controlled) return;
  await nextTick();
  if (select.value !== props.modelValue) select.value = props.modelValue;
}

/** In an open list of the panel the focus and the press are on an option, where a system list kept them from the page: j, k, Escape or a press there are the list's, not the queue's or the row's that holds it. */
function keepInsideTheList(event: Event): void {
  if (event.target instanceof Element && event.target.closest('option') !== null) event.stopPropagation();
}
</script>

<template>
  <div
    class="field"
    :class="{ 'field--compact': compact }"
  >
    <label
      class="field__label"
      :class="{ 'sr-only': hideLabel }"
      :for="id"
    >{{ label }}</label>
    <select
      :id="id"
      ref="control"
      class="field__control"
      :value="modelValue"
      :disabled="disabled || undefined"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="descriptions"
      @change="onChange"
      @keydown="keepInsideTheList"
      @click="keepInsideTheList"
    >
      <!-- `component` because Vue's template compiler knows neither of them inside a select; the browser takes this button as the closed select, mirroring the chosen option into `selectedcontent`. -->
      <component
        :is="'button'"
        v-if="marked"
        class="field__button"
        type="button"
        aria-hidden="true"
      >
        <component
          :is="'selectedcontent'"
          class="field__chosen"
        />
      </component>
      <option
        v-if="placeholder !== undefined"
        class="field__option"
        value=""
      >
        <UiSelectMark :word="placeholder" />
      </option>
      <OptionGroup
        v-for="(section, index) in sections"
        :key="index"
        :name="section.group"
      >
        <option
          v-for="option in section.options"
          :key="option.value"
          class="field__option"
          :value="option.value"
          :disabled="option.disabled || undefined"
        >
          <UiSelectMark
            :word="option.label"
            :mark="option.mark"
          />
        </option>
      </OptionGroup>
    </select>
    <p
      v-if="hint"
      :id="hintId"
      class="field__hint"
    >{{ hint }}</p>
    <p
      v-if="error"
      :id="errorId"
      class="field__error"
      data-part="error"
    >{{ error }}</p>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.field__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The select itself is styled once for the whole panel (assets/css/base.css); in a column it keeps the width of its content instead of stretching. */
.field__control {
  align-self: flex-start;
}

/* The error of a field, as in UiInput: only the ground colour, so the chevron of the closed select stays. */
.field__control[aria-invalid='true'] {
  background-color: var(--color-error-bg);
  border-color: var(--color-error-line);
  border-width: 2px;
}

.field__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.field__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The open list of the panel. Only with a mouse: on a touch screen `base-select` would take away the phone's own picker, which stays, and a browser without it keeps the system list. */
@supports (appearance: base-select) {
  @media (hover: hover) and (pointer: fine) {
    .field__control,
    .field__control::picker(select) {
      appearance: base-select;
    }

    .field__control {
      display: inline-flex;
      align-items: center;
    }

    /* The chevron stays the panel's (assets/css/base.css). */
    .field__control::picker-icon {
      display: none;
    }

    .field__button {
      display: flex;
      align-items: center;
      width: 100%;
      min-width: 0;
      padding: 0;
      color: inherit;
      font: inherit;
      background: none;
      border: 0;
    }

    .field__chosen {
      display: flex;
      align-items: center;
      min-width: 0;
      overflow: hidden;
    }

    /* A floating list on the Pop layer, as wide as its select at least, inside the screen at most. */
    .field__control::picker(select) {
      --color-surface: var(--color-surface-pop);
      min-width: anchor-size(width);
      max-width: min(28rem, calc(100vw - 2rem));
      max-height: min(18rem, 60vh);
      margin-block: var(--space-1);
      padding: var(--space-1);
      overflow-y: auto;
      color: var(--color-ink);
      background: var(--color-surface-pop);
      border: 1px solid var(--color-line);
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-pop);
    }

    .field__option {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-height: var(--control-height);
      padding: var(--space-1) var(--space-2);
      color: var(--color-ink);
      background: transparent;
      border-radius: var(--radius-sm);
      cursor: pointer;
    }

    /* In the list a long word wraps, whole; the closed select ends it in an ellipsis. */
    .field__option :deep(.select-mark__word) {
      white-space: normal;
    }

    /* The name of a group is a heading: its options keep their own look. */
    .field__group {
      color: var(--color-ink-muted);
      font-weight: 600;
    }

    .field__group > .field__option {
      font-weight: 400;
    }

    .field__option:enabled:hover {
      background: var(--color-surface-sunken);
    }

    .field__option:checked {
      font-weight: 600;
      background: var(--color-selected);
    }

    .field__option:focus-visible {
      outline: var(--focus-ring);
      outline-offset: -2px;
    }

    .field__option:disabled {
      color: var(--color-ink-muted);
      cursor: default;
      opacity: 0.7;
    }

    .field__option::checkmark {
      order: 1;
      margin-inline-start: auto;
      color: var(--color-action-text);
    }

    /* The 44 px of a phone-sized window (a phone itself keeps its own picker). */
    @media (max-width: 47.99rem) {
      .field__option {
        min-height: var(--tap);
      }
    }
  }
}
</style>
