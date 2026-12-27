<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { momentWords, timeToday } from '../../utils/bulletins';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import ServiceComponents from './monitoring/ServiceComponents.vue';
import ServiceName from './monitoring/ServiceName.vue';

/**
 * ADR-0173 §7, in the draft of an alert: the services of its alerts that nobody said yet what they affect, each with its components to choose. `remembers`: who chooses may also tell the
 * table, for the next alerts, which is what a ticked one does with the next saving. An alert may name many, so they come a few at a time.
 */
const props = defineProps<{
  services: ReadonlyArray<{ name: string; since: string }>;
  options: ReadonlyArray<{ value: string; label: string }>;
  chosenOf: (name: string) => readonly string[];
  isTicked: (name: string) => boolean;
  remembers: boolean;
  now: number;
}>();
defineEmits<{ choose: [name: string, componentIds: string[]]; tick: [name: string, on: boolean] }>();
const { t, locale } = useI18n();

const SHOWN = 10;
const whole = ref(false);
const shown = computed(() => (whole.value ? props.services : props.services.slice(0, SHOWN)));
const list = useTemplateRef<HTMLElement>('list');
/** The button leaves with what it does: the focus goes on to the first one it showed. */
async function showAll(): Promise<void> {
  whole.value = true;
  await nextTick();
  list.value?.children[SHOWN]?.querySelector<HTMLElement>('button')?.focus();
}

function sinceWords(since: string): string {
  const time = timeToday(since, props.now, locale.value);
  return time === undefined ? t('shirase.bulletins.unknown.sinceDate', { date: momentWords(since, props.now, locale.value) }) : t('shirase.bulletins.unknown.sinceTime', { time });
}
</script>

<template>
  <div
    class="unknown"
    data-part="unknown-services"
  >
    <p class="cfg-muted">
      {{ t('shirase.bulletins.unknown.text', services.length) }}
    </p>
    <ul
      ref="list"
      class="unknown__list"
    >
      <li
        v-for="{ name, since } in shown"
        :key="name"
        class="unknown__row"
        data-part="unknown-service"
      >
        <div class="unknown__words">
          <ServiceName :name="name" />
          <span
            class="cfg-muted unknown__since"
            data-part="since"
          >{{ sinceWords(since) }}</span>
        </div>
        <ServiceComponents
          v-if="options.length > 0"
          class="unknown__choice"
          :name="name"
          :options="options"
          :model-value="chosenOf(name)"
          @update:model-value="$emit('choose', name, $event)"
        />
        <UiCheckbox
          v-if="remembers && chosenOf(name).length > 0"
          class="unknown__remember"
          data-part="remember"
          :label="t('shirase.bulletins.unknown.remember')"
          :model-value="isTicked(name)"
          @update:model-value="$emit('tick', name, $event)"
        />
      </li>
    </ul>
    <UiButton
      v-if="shown.length < services.length"
      variant="quiet"
      data-part="more-unknown"
      @click="showAll"
    >
      {{ t('shirase.bulletins.unknown.more', services.length - shown.length) }}
    </UiButton>
  </div>
</template>

<style scoped>
.unknown {
  display: grid;
  justify-items: start;
  gap: var(--space-3);
  min-width: 0;
}

.unknown__list {
  justify-self: stretch;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.unknown__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-3);
}

.unknown__row + .unknown__row {
  border-top: 1px solid var(--color-line);
}

.unknown__words {
  display: grid;
  justify-items: start;
  gap: var(--space-1);
  min-width: 0;
}

.unknown__since {
  font-size: var(--text-sm);
}

.unknown__remember {
  grid-column: 1 / -1;
}

@media (max-width: 47.99rem) {
  .unknown__row {
    grid-template-columns: minmax(0, 1fr);
    row-gap: var(--space-2);
  }
}
</style>
