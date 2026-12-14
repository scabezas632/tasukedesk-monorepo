<script setup lang="ts">
import { useId } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

/**
 * The steps of a rule, from top to bottom: when, if, each thing it does and what comes after. Each one says what it holds in the words of the rule's sentence and opens its detail. `chosen` is the id of the
 * open one (`when`, `if`, `add` while an action is being chosen, `after`, or the key of an action). `errors` holds, by the id of a step, what it still needs; `actionsError` is said at the button that adds one.
 */
defineProps<{
  when: string;
  all: readonly string[];
  any: readonly string[];
  actions: readonly { readonly id: string; readonly text: string; readonly customerSees: boolean }[];
  stops: boolean;
  chosen: string;
  errors: Readonly<Record<string, string | undefined>>;
  actionsError?: string;
}>();
const emit = defineEmits<{ choose: [id: string] }>();
const { t } = useI18n();
const actionsErrorId = useId();
</script>

<template>
  <nav
    class="steps"
    :aria-label="t('config.automations.steps.list')"
    data-part="automation-actions"
  >
    <ol class="steps__list">
      <li class="steps__item">
        <button
          type="button"
          class="step"
          data-part="rule-step"
          :aria-current="chosen === 'when' ? 'step' : undefined"
          @click="emit('choose', 'when')"
        >
          <span class="step__mark"><UiIcon name="clock" /></span>
          <span class="step__body">
            <span
              class="step__title"
              data-part="step-title"
            >{{ t('config.automations.steps.when') }}</span>
            <strong>{{ when }}</strong>
            <span
              v-if="errors.when"
              class="step__error"
              data-part="step-error"
            ><UiIcon
              name="octagon-x"
              :size="16"
            />{{ errors.when }}</span>
          </span>
        </button>
      </li>
      <li class="steps__item">
        <button
          type="button"
          class="step"
          data-part="rule-step"
          :aria-current="chosen === 'if' ? 'step' : undefined"
          @click="emit('choose', 'if')"
        >
          <span class="step__mark"><UiIcon name="funnel" /></span>
          <span class="step__body">
            <span
              class="step__title"
              data-part="step-title"
            >{{ t('config.automations.steps.if') }}</span>
            <strong v-if="all.length + any.length === 0">{{ t('config.automations.steps.everyTicket') }}</strong>
            <strong
              v-for="(text, index) in all"
              :key="`all-${index}`"
            >{{ text }}</strong>
            <template v-if="any.length > 0">
              <span class="step__lead">{{ t(`config.automations.steps.${all.length > 0 ? 'anyAfterAll' : 'any'}`) }}</span>
              <strong
                v-for="(text, index) in any"
                :key="`any-${index}`"
              >{{ text }}</strong>
            </template>
            <span
              v-if="errors.if"
              class="step__error"
              data-part="step-error"
            ><UiIcon
              name="octagon-x"
              :size="16"
            />{{ errors.if }}</span>
          </span>
        </button>
      </li>
      <li
        v-for="(action, index) in actions"
        :key="action.id"
        class="steps__item"
      >
        <button
          type="button"
          class="step"
          data-part="rule-step"
          :aria-current="chosen === action.id ? 'step' : undefined"
          @click="emit('choose', action.id)"
        >
          <span class="step__mark"><UiIcon :name="action.customerSees ? 'mail' : 'check'" /></span>
          <span class="step__body">
            <span
              class="step__title"
              data-part="step-title"
            >{{ t(`config.automations.steps.${index === 0 ? 'then' : 'andThen'}`) }}</span>
            <strong>{{ action.text }}</strong>
            <span
              v-if="action.customerSees"
              class="step__customer"
            >{{ t('config.automations.sentence.customerSees') }}</span>
            <span
              v-if="errors[action.id]"
              class="step__error"
              data-part="step-error"
            ><UiIcon
              name="octagon-x"
              :size="16"
            />{{ errors[action.id] }}</span>
          </span>
        </button>
      </li>
      <li
        class="steps__item steps__item--add"
        :data-invalid="actionsError ? '' : undefined"
      >
        <p
          v-if="actionsError"
          :id="actionsErrorId"
          class="step__error"
          data-part="error"
        >
          {{ actionsError }}
        </p>
        <UiButton
          variant="secondary"
          data-part="add-action"
          :aria-current="chosen === 'add' ? 'step' : undefined"
          :aria-describedby="actionsError ? actionsErrorId : undefined"
          @click="emit('choose', 'add')"
        >
          <UiIcon name="plus" />
          {{ t('config.automations.editor.addAction') }}
        </UiButton>
      </li>
      <li class="steps__item">
        <button
          type="button"
          class="step"
          data-part="rule-step"
          :aria-current="chosen === 'after' ? 'step' : undefined"
          @click="emit('choose', 'after')"
        >
          <span class="step__mark"><UiIcon name="split" /></span>
          <span class="step__body">
            <span
              class="step__title"
              data-part="step-title"
            >{{ t('config.automations.steps.after') }}</span>
            <strong>{{ t(`config.automations.after.${stops ? 'stops' : 'goesOn'}`) }}</strong>
          </span>
        </button>
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.steps__list {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}
/* The line that joins a step to the one before it, through the gap and in step with the marks. */
.steps__item {
  position: relative;
}
.steps__item + .steps__item::before {
  content: '';
  position: absolute;
  inset-block-start: calc(-1 * var(--space-4));
  inset-inline-start: calc(var(--space-4) + 1.125rem - 1px);
  block-size: var(--space-4);
  inline-size: 2px;
  background: var(--color-line-strong);
}
.step {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  inline-size: 100%;
  min-block-size: 4rem;
  padding: var(--space-3) var(--space-4);
  color: var(--color-ink);
  text-align: start;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  cursor: pointer;
}
.step:hover {
  border-color: var(--color-line-strong);
}
/* An edge of 2 px drawn inside, so nothing moves when the choice does. */
.step[aria-current] {
  border-color: var(--color-action-text);
  box-shadow: inset 0 0 0 1px var(--color-action-text);
}
/* The button carries the mark of the open step too, while an action is being chosen. */
.steps__item--add [aria-current] {
  box-shadow: inset 0 0 0 1px var(--color-action-text);
}
.step__mark {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}
.step__body {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.step__body strong {
  font-weight: 600;
}
.step__title,
.step__lead {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.step__title {
  font-weight: 600;
}
.step__customer {
  font-size: var(--text-sm);
  font-weight: 600;
}
.step__error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1);
  margin: var(--space-1) 0 0;
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}
.steps__item--add .step__error {
  margin: 0 0 var(--space-2);
}
</style>
