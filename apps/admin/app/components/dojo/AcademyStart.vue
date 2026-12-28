<script setup lang="ts">
import { computed, resolveComponent, useId } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0170 §8, «Puesta en marcha» (presentational): what is missing for the academy to work, in the order it is done. A pending step that can be done here is pressed: the first leads to the
 * articles, `open` asks for the dialog of the part of the others. The address of the certificates is a step only where somebody can give one (`selfHosted`). With every step done, or while the
 * number of published articles is not known (`published`), there is no card.
 */
const props = defineProps<{ settings: KnowledgeSettings; selfHosted: boolean; published?: number }>();
const emit = defineEmits<{ open: [part: 'suggestions' | 'academy'] }>();
const { t } = useI18n();
const headingId = `start-${useId()}`;
const NuxtLink = resolveComponent('NuxtLink');

interface Step {
  readonly key: 'publish' | 'suggestions' | 'academy' | 'certificates';
  readonly done: boolean;
  readonly detail: string;
}

const steps = computed<readonly Step[]>(() => {
  const { suggestsArticles, academyUrl, portal, certificateAddress } = props.settings;
  const where = academyUrl ?? portal?.url; // ADR-0176 §1
  const published = props.published ?? 0;
  const all: Step[] = [
    { key: 'publish', done: published > 0, detail: published > 0 ? t('dojo.settings.start.publish.done', published) : t('dojo.settings.start.publish.pending') },
    { key: 'suggestions', done: suggestsArticles, detail: suggestsArticles ? t('dojo.settings.start.suggestions.done') : t('dojo.settings.start.suggestions.pending') },
    { key: 'academy', done: where !== undefined, detail: where?.replace('https://', '') ?? t('dojo.settings.start.academy.pending') },
  ];
  const address = certificateAddress.forCustomers;
  if (props.selfHosted) all.push({ key: 'certificates', done: address, detail: address ? certificateAddress.url.replace('https://', '') : t('dojo.settings.start.certificates.pending') });
  return all;
});
const done = computed(() => steps.value.filter((step) => step.done).length);

function tag(step: Step): unknown {
  if (step.done || step.key === 'certificates') return 'div';
  return step.key === 'publish' ? NuxtLink : 'button';
}
function attributes(step: Step): object {
  if (step.done || step.key === 'certificates') return {};
  if (step.key === 'publish') return { to: '/dojo' };
  const part = step.key;
  return { type: 'button', onClick: () => emit('open', part) };
}
</script>

<template>
  <section
    v-if="published !== undefined && done < steps.length"
    class="start cfg-card"
    :aria-labelledby="headingId"
    data-part="academy-start"
  >
    <header class="start__head">
      <h2
        :id="headingId"
        class="start__title"
      >
        {{ t('dojo.settings.start.title') }}
      </h2>
      <p class="start__progress cfg-muted">
        {{ t('dojo.settings.start.progress', { done, total: steps.length }) }}
      </p>
    </header>
    <ol class="start__steps">
      <li
        v-for="(step, index) in steps"
        :key="step.key"
        class="start__item"
        :class="step.done ? 'start__item--done' : 'start__item--pending'"
      >
        <component
          :is="tag(step)"
          class="start__step"
          :data-part="`start-step-${step.key}`"
          v-bind="attributes(step)"
        >
          <span
            class="start__rail"
            aria-hidden="true"
          >
            <span class="start__mark">
              <UiIcon
                v-if="step.done"
                name="check"
                :size="16"
              />
              <template v-else>{{ index + 1 }}</template>
            </span>
          </span>
          <span class="start__text">
            <span
              class="start__name"
              data-part="step-title"
            >{{ t(`dojo.settings.start.${step.key}.title`) }}</span>
            <span
              class="sr-only"
              data-part="step-state"
            >{{ step.done ? t('dojo.settings.start.done') : t('dojo.settings.start.pending') }}</span>
            <span
              class="start__detail cfg-muted"
              data-part="step-detail"
            >{{ step.detail }}</span>
          </span>
        </component>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.start {
  display: grid;
  gap: var(--space-4);
  container-type: inline-size;
}

.start__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
}

.start__title {
  margin: 0;
  font-size: var(--text-lg);
}

.start__progress {
  font-size: var(--text-sm);
}

/* Down the page where it is narrow, with the line at the left of the text. */
.start__steps {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.start__step {
  display: grid;
  grid-template-columns: 2rem minmax(0, 1fr);
  gap: var(--space-3);
  width: 100%;
  min-height: var(--tap);
  padding: 0;
  color: var(--color-ink);
  font: inherit;
  text-align: start;
  text-decoration: none;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
}

button.start__step,
a.start__step {
  cursor: pointer;
}

button .start__name,
a .start__name {
  color: var(--color-action-text);
}

button.start__step:hover .start__name,
a.start__step:hover .start__name {
  text-decoration: underline;
}

.start__rail {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.start__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2rem;
  height: 2rem;
  font-size: var(--text-xs);
  font-weight: 700;
  border: 1.5px solid;
  border-radius: 50%;
}

.start__item--done .start__mark {
  color: var(--color-success-ink);
  background: var(--color-success-bg);
  border-color: var(--color-success-line);
}

.start__item--pending .start__mark {
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.start__item:not(:last-child) .start__rail::after {
  content: '';
  flex: 1;
  border: 0 solid var(--color-line-strong);
  border-inline-start-width: 2px;
}

.start__item--done:not(:last-child) .start__rail::after {
  border-color: var(--color-success-line);
}

.start__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding-block-end: var(--space-3);
  overflow-wrap: anywhere;
}

.start__name {
  font-weight: 700;
}

.start__detail {
  font-size: var(--text-sm);
}

@container (min-width: 44rem) {
  .start__steps {
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
  }

  .start__step {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    height: 100%;
    align-content: start;
  }

  .start__rail {
    flex-direction: row;
  }

  .start__item:not(:last-child) .start__rail::after {
    border-inline-start-width: 0;
    border-block-start-width: 2px;
  }

  .start__text {
    padding: 0 var(--space-4) 0 0;
  }
}
</style>
