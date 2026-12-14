<script setup lang="ts">
import { useId } from 'vue';
import UiIcon from './UiIcon.vue';

/**
 * DESIGN.md, «Switch»: an option that is on or off and shows at once (Tasu or the seal in the widget's preview), where a `UiCheckbox` is a yes/no answer inside a form or a
 * list. A native `button` with the switch role, so Space and Enter press it, holding its track and its visible label: the whole line is the 44 px target and the label is
 * its name. The state is `aria-checked`, the thumb's side and a check on the filled track, never colour alone. A hint under it describes it.
 *
 * `state`: in the row of a list, where what it turns on is already in sight, the word of the state («Activa») shows in place of the label, which is still its name. `busy`: the
 * answer is on its way; it keeps the focus and its state, and takes no press.
 */
const props = withDefaults(defineProps<{ label: string; modelValue: boolean; hint?: string; disabled?: boolean; state?: string; busy?: boolean }>(), { hint: undefined, disabled: false, state: undefined, busy: false });
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const hintId = `${useId()}-hint`;
const toggle = (): void => {
  if (!props.disabled && !props.busy) emit('update:modelValue', !props.modelValue);
};
</script>

<template>
  <div class="switch">
    <button
      type="button"
      role="switch"
      class="switch__control"
      :aria-checked="modelValue ? 'true' : 'false'"
      :aria-label="state ? label : undefined"
      :aria-busy="busy ? 'true' : undefined"
      :aria-describedby="hint ? hintId : undefined"
      :disabled="disabled || undefined"
      @click="toggle"
    >
      <span
        class="switch__track"
        data-part="switch-track"
        :data-state="modelValue ? 'on' : 'off'"
        aria-hidden="true"
      >
        <UiIcon
          v-if="modelValue"
          class="switch__check"
          name="check"
          :size="14"
        />
        <span class="switch__thumb" />
      </span>
      <span
        v-if="state"
        class="switch__label"
        data-part="switch-state"
        aria-hidden="true"
      >{{ state }}</span>
      <span
        v-else
        class="switch__label"
      >{{ label }}</span>
    </button>
    <p
      v-if="hint"
      :id="hintId"
      class="switch__hint"
      data-part="hint"
    >{{ hint }}</p>
  </div>
</template>

<style scoped>
.switch {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.switch__control {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  align-self: flex-start;
  min-height: var(--tap);
  padding: 0;
  color: var(--color-ink);
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.switch__control:disabled {
  cursor: default;
  opacity: 0.6;
}

.switch__control[aria-busy='true'] {
  cursor: progress;
}

.switch__control[aria-busy='true'] .switch__track {
  opacity: 0.6;
}

/* Off: the sunken ground on the control edge, the thumb in muted ink at the start. */
.switch__track {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  inline-size: 2.75rem;
  block-size: 1.5rem;
  padding-inline: 3px;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: 999px;
  transition: background-color var(--motion-quick);
}

.switch__thumb {
  inline-size: 1rem;
  block-size: 1rem;
  margin-inline-start: 0;
  background: var(--color-ink-muted);
  border-radius: 50%;
  transition: margin-inline-start var(--motion-quick);
}

/* On: the action fill, the thumb in the action's ink at the end, and a check at the start. */
.switch__track[data-state='on'] {
  background: var(--color-action);
  border-color: transparent;
}

.switch__track[data-state='on'] .switch__thumb {
  margin-inline-start: auto;
  background: var(--color-action-ink);
}

.switch__check {
  position: absolute;
  inset-inline-start: 5px;
  color: var(--color-action-ink);
}

.switch__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

.switch__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
