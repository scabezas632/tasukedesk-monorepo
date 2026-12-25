<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import UiIcon from '../ui/UiIcon.vue';

/**
 * A group of the list under its head, with what the caller puts in it. On a phone the head opens and closes it: `starts` says how it begins, and it begins again when that changes (a search
 * opens every group).
 */
const props = defineProps<{ title: string; count: number; collapsible: boolean; starts: boolean }>();
const { t } = useI18n();
const headingId = useId();
const bodyId = useId();

const chosen = ref<boolean>();
watch(
  () => props.starts,
  () => (chosen.value = undefined),
);
const open = computed(() => !props.collapsible || (chosen.value ?? props.starts));
const counted = computed(() => t('dojo.articles.count', { count: props.count }, props.count));
</script>

<template>
  <section
    class="group"
    :aria-labelledby="headingId"
    data-part="article-group"
  >
    <h2
      class="group__head"
      :class="{ 'group__head--closed': !open }"
    >
      <component
        :is="collapsible ? 'button' : 'span'"
        class="group__toggle"
        :type="collapsible ? 'button' : undefined"
        :aria-expanded="collapsible ? open : undefined"
        :aria-controls="collapsible ? bodyId : undefined"
        @click="collapsible && (chosen = !open)"
      >
        <span
          :id="headingId"
          class="group__name"
          data-part="group-name"
        >{{ title }}</span>
        {{ ' ' }}
        <span
          class="group__count"
          data-part="group-count"
        >
          <template v-if="collapsible"><span aria-hidden="true">{{ count }}</span><span class="sr-only">{{ counted }}</span></template>
          <template v-else>{{ counted }}</template>
        </span>
        <UiIcon
          v-if="collapsible"
          class="group__chevron"
          :name="open ? 'chevron-up' : 'chevron-down'"
          :size="18"
        />
      </component>
    </h2>
    <div
      v-show="open"
      :id="bodyId"
    >
      <slot />
    </div>
  </section>
</template>

<style scoped>
.group__head {
  margin: 0;
  font-size: var(--text-base);
  background: var(--color-surface-sunken);
  border-top: 1px solid var(--color-line);
}

.group__head--closed {
  background: transparent;
}

.group:first-child .group__head {
  border-top: 0;
}

.group__toggle {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 2.5rem;
  padding: var(--space-1) var(--space-4);
  text-align: start;
}

/* The head is the whole of the button: none of the look of one. */

button.group__toggle {
  min-height: var(--tap);
  background: transparent;
  border: 0;
  cursor: pointer;
}

.group__name {
  overflow-wrap: anywhere;
}

.group__count {
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink-muted);
}

.group__chevron {
  flex: none;
  margin-inline-start: auto;
}
</style>
