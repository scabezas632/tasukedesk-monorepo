<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleLanguage, ArticleStatus } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import type { WayStep } from '../../utils/ways';
import UiIcon from '../ui/UiIcon.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * One course, or one path of courses (ADR-0177 §3), of its list: its title, its state and who completed it, and under them its steps joined by a line. Without steps, a box that leads to
 * add the first one (`add`).
 */
const props = defineProps<{ one: 'course' | 'path'; to: string; title: string; status: ArticleStatus; languages: readonly ArticleLanguage[]; finishers: number; steps: readonly WayStep[]; add: { readonly part: string; readonly label: string; readonly none: string } }>();
const { t, n, locale } = useI18n();
const many = computed(() => (props.one === 'course' ? 'courses' : 'paths'));

const said = computed(() => {
  if (props.steps.length === 0) return props.add.none;
  if (props.finishers > 0) return t(`dojo.${many.value}.finishers`, { count: n(props.finishers) }, props.finishers);
  return props.status === 'DRAFT' ? undefined : t(`dojo.${many.value}.nobody`);
});

/** Said only of one that is told of in more than one (ADR-0172 §5). */
const toldIn = computed(() => {
  const names = props.languages.map((language) => t(`dojo.languages.name.${language}`));
  return names.length < 2 ? undefined : t('dojo.languages.in', { languages: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names) });
});
</script>

<template>
  <article
    class="cfg-card way-card"
    :data-part="one"
  >
    <div class="way-card__head">
      <h2>
        <NuxtLink
          class="way-card__title"
          :data-part="`${one}-title`"
          :to="to"
        >
          {{ title }}
        </NuxtLink>
      </h2>
      <UiStateTag
        :state="ARTICLE_STATE_MARK[status]"
        :label="t(`dojo.${many}.status.${status}`)"
      />
      <span
        v-if="toldIn"
        class="way-card__languages"
        :data-part="`${one}-languages`"
      >{{ toldIn }}</span>
      <span
        v-if="said"
        class="way-card__finishers"
        :data-part="`${one}-finishers`"
      >{{ said }}</span>
    </div>
    <div
      v-if="steps.length === 0"
      class="way-card__start"
    >
      <p>{{ t(`dojo.${many}.start`) }}</p>
      <NuxtLink
        v-if="status !== 'ARCHIVED'"
        class="way-card__add"
        :data-part="add.part"
        :to="`${to}?add=1`"
      >
        <UiIcon
          name="plus"
          :size="18"
        />
        {{ add.label }}
      </NuxtLink>
    </div>
    <div
      v-else
      class="way-card__way"
    >
      <ol
        class="way-card__steps"
        role="list"
      >
        <li
          v-for="step in steps"
          :key="step.key"
          class="way-card__step"
          :data-part="`${one}-step`"
        >
          <span
            class="way-card__mark"
            aria-hidden="true"
          >
            <template v-if="'number' in step.mark">{{ step.mark.number }}</template>
            <UiIcon
              v-else
              :name="step.mark.icon"
              :size="16"
            />
          </span>
          <span
            class="way-card__text"
            data-part="step-text"
          >
            <span :class="{ 'way-card__ending': step.ending }">{{ step.title }}</span>
            <span
              v-if="step.note"
              class="way-card__note"
            >{{ step.note }}</span>
            <span
              v-if="step.unpublished"
              class="way-card__unpublished"
            >
              <UiIcon
                name="triangle-alert"
                :size="14"
              />{{ t('dojo.courses.unpublished') }}
            </span>
          </span>
        </li>
      </ol>
    </div>
  </article>
</template>

<style scoped>
.way-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.way-card__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
}

.way-card h2,
.way-card p {
  margin: 0;
}

.way-card h2 {
  min-width: 0;
  font-size: var(--text-md);
}

.way-card__title {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  overflow-wrap: anywhere;
  text-decoration: none;
}

.way-card__title:hover {
  text-decoration: underline;
}

.way-card__languages {
  color: var(--color-ink-muted);
}

.way-card__finishers {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
}

.way-card__way {
  container: way-steps / inline-size;
}

/* Six equal columns, so the steps of every card stand under each other. */
.way-card__steps {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin: 0;
  padding: 0;
  list-style: none;
}

.way-card__step {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-start;
  min-width: 0;
}

/* The line from one circle to the next. */
.way-card__step:not(:last-child)::before {
  content: '';
  position: absolute;
  inset-block-start: 0.8125rem;
  inset-inline: 1.75rem 0;
  border-block-start: 2px solid var(--color-line);
}

.way-card__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  font-size: var(--text-xs);
  font-weight: 700;
  background: var(--color-surface);
  border: 1.5px solid var(--color-line-strong);
  border-radius: 50%;
}

.way-card__text {
  display: grid;
  justify-items: start;
  min-width: 0;
  padding-inline-end: var(--space-4);
  font-size: var(--text-sm);
  line-height: var(--leading-tight);
  overflow-wrap: anywhere;
}

.way-card__ending {
  font-weight: 700;
}

.way-card__note {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.way-card__unpublished {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.way-card__start {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-1) var(--space-4);
  color: var(--color-ink-muted);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

.way-card__add {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: none;
}

/* On a phone it is on a line of its own more often than not: it starts where the others do. */
@media (max-width: 47.99rem) {
  .way-card__finishers {
    margin-inline-start: 0;
  }
}

/* Where six do not fit, the steps go down the card with the line at their left. */
@container way-steps (max-width: 40rem) {
  .way-card__steps {
    grid-template-columns: minmax(0, 1fr);
  }

  .way-card__step {
    flex-direction: row;
    gap: var(--space-3);
    padding-block-end: var(--space-3);
  }

  .way-card__step:last-child {
    padding-block-end: 0;
  }

  .way-card__step:not(:last-child)::before {
    inset-block: 1.75rem 0;
    inset-inline: 0.8125rem auto;
    border-block-start: 0;
    border-inline-start: 2px solid var(--color-line);
  }

  .way-card__text {
    padding-block-start: 0.25rem;
    padding-inline-end: 0;
  }
}
</style>
