<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { ACTIVITY_VIEWS } from '../../utils/ticket-activity';
import type { ActivityView } from '../../utils/ticket-activity';

/**
 * ADR-0067 §1, §9: «Conversación / Historial / Todo», a radio group compact enough for a phone. Only the checked view is in the tab order; the arrow keys (and Home, End) move
 * the choice and the focus, wrapping around, as a native radio group does. `controls` is the id of the area the views fill.
 */
const props = defineProps<{ view: ActivityView; controls: string }>();
const emit = defineEmits<{ 'update:view': [view: ActivityView] }>();
const { t } = useI18n();

const radios = ref<HTMLButtonElement[]>([]);
/** Set by a key: the focus follows the view once the parent has switched to it. */
let focusFollows = false;

const choose = (view: ActivityView): void => {
  if (view !== props.view) emit('update:view', view);
};
const onKey = (event: KeyboardEvent, index: number): void => {
  const last = ACTIVITY_VIEWS.length - 1;
  const target = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: last }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const next = ACTIVITY_VIEWS[(target + ACTIVITY_VIEWS.length) % ACTIVITY_VIEWS.length]!;
  focusFollows = next !== props.view;
  choose(next);
};
watch(
  () => props.view,
  async (view) => {
    if (!focusFollows) return;
    focusFollows = false;
    await nextTick();
    radios.value[ACTIVITY_VIEWS.indexOf(view)]?.focus();
  },
);
</script>

<template>
  <div
    class="activity-switch"
    role="radiogroup"
    :aria-label="t('tickets.activity.label')"
    data-part="activity-switch"
  >
    <button
      v-for="(option, index) in ACTIVITY_VIEWS"
      :key="option"
      ref="radios"
      type="button"
      role="radio"
      class="activity-switch__option"
      :data-view="option"
      :aria-checked="option === view ? 'true' : 'false'"
      :aria-controls="controls"
      :tabindex="option === view ? 0 : -1"
      @click="choose(option)"
      @keydown="onKey($event, index)"
    >
      {{ t(`tickets.activity.views.${option}`) }}
    </button>
  </div>
</template>

<style scoped>
.activity-switch {
  display: inline-flex;
  max-inline-size: 100%;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.activity-switch__option {
  flex: 1 1 auto;
  min-block-size: var(--tap);
  padding-inline: var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  background: var(--color-surface);
  border: none;
  cursor: pointer;
}

.activity-switch__option + .activity-switch__option {
  border-inline-start: 1px solid var(--color-line-strong);
}

.activity-switch__option[aria-checked='true'] {
  color: var(--color-ink);
  background: var(--color-selected);
}

.activity-switch__option:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}
</style>
