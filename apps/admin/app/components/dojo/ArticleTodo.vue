<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { Todo } from '../../utils/article-list';
import { formatShortDate } from '../../utils/format';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';

/** What there is to do, each with the way to do it: one card per thing at a desk, one card that shows them one at a time on a phone. */
const props = defineProps<{ todos: readonly Todo[]; phone: boolean; /** Whether the agent may publish what they wrote. */ publishes: boolean }>();
const { t, locale } = useI18n();
const headingId = useId();

const position = ref(0);
const index = computed(() => position.value % props.todos.length);

interface Card {
  readonly key: string;
  readonly icon: IconName;
  readonly title: string;
  readonly text: string;
  readonly action: string;
  readonly to: string;
}
const ARTICLES = '/dojo/articles';
/** «one more» and «several more» are other words than «this one»: the text of the plural goes by how many more there are. */
const said = (key: string, named: Record<string, unknown>, rest: number): string => t(key, { ...named, rest }, rest);

function card(todo: Todo): Card {
  if (todo.kind === 'gap') {
    const tickets = todo.topic.capped ? t('dojo.indicators.topics.capped', { count: todo.topic.count }) : t('dojo.indicators.topics.tickets', { count: todo.topic.count }, todo.topic.count);
    const topic = todo.topic.path.join(t('common.pathSeparator'));
    return { key: todo.kind, icon: 'inbox', title: t('dojo.articles.todo.gap.title'), text: said('dojo.articles.todo.gap.text', { topic, tickets }, todo.rest), action: t('dojo.articles.todo.gap.action'), to: `${ARTICLES}/new?topic=${encodeURIComponent(todo.topic.id)}` };
  }
  const named = { title: todo.article.title };
  const to = `${ARTICLES}/${todo.article.id}`;
  if (todo.kind === 'review') {
    const title = t(`dojo.articles.todo.review.${todo.when}`, { date: formatShortDate(todo.on, locale.value, 'UTC') });
    const text = said(`dojo.articles.todo.review.${todo.when === 'overdue' ? 'overdueText' : 'text'}`, named, todo.rest);
    return { key: todo.kind, icon: 'triangle-alert', title, text, action: t('dojo.articles.todo.review.action'), to };
  }
  if (todo.kind === 'outdated') return { key: todo.kind, icon: 'triangle-alert', title: t('dojo.articles.todo.outdated.title'), text: said('dojo.articles.todo.outdated.text', named, todo.rest), action: t('dojo.articles.todo.outdated.action'), to };
  if (todo.kind === 'unowned') return { key: todo.kind, icon: 'user', title: t('dojo.articles.todo.unowned.title'), text: said('dojo.articles.todo.unowned.text', named, todo.rest), action: t('dojo.articles.todo.unowned.action'), to };
  const title = !todo.mine ? t('dojo.articles.todo.draft.other', { name: todo.name }) : t(`dojo.articles.todo.draft.${props.publishes ? 'publish' : 'continue'}`);
  return { key: todo.kind, icon: 'edit', title, text: said('dojo.articles.todo.draft.text', named, todo.rest), action: t(`dojo.articles.todo.draft.${todo.mine ? 'action' : 'review'}`), to };
}
const cards = computed(() => props.todos.map(card));
/** On a phone the next one takes the place of the last: «Siguiente» stays under the finger, with the focus, and what it brought is said. */
const shown = computed(() => (props.phone ? cards.value.slice(index.value, index.value + 1).map((item) => ({ ...item, place: 'shown' })) : cards.value.map((item) => ({ ...item, place: item.key }))));
</script>

<template>
  <section
    class="todo"
    :class="{ 'todo--card': phone }"
    :aria-labelledby="headingId"
    data-part="todos"
  >
    <div class="todo__head">
      <h2 :id="headingId">
        {{ t('dojo.articles.todo.title') }}
      </h2>
      <span
        v-if="phone && cards.length > 1"
        class="todo__position"
        data-part="todo-position"
      >{{ t('dojo.articles.todo.position', { n: index + 1, total: cards.length }) }}</span>
    </div>
    <ul class="todo__list">
      <li
        v-for="item in shown"
        :key="item.place"
        class="todo__item"
        data-part="todo"
      >
        <span
          class="todo__mark"
          :class="{ 'todo__mark--warning': item.key === 'review' || item.key === 'outdated' }"
          aria-hidden="true"
        >
          <UiIcon
            :name="item.icon"
            :size="20"
          />
        </span>
        <div
          class="todo__words"
          :aria-live="phone ? 'polite' : undefined"
        >
          <h3>{{ item.title }}</h3>
          <p>{{ item.text }}</p>
        </div>
        <div class="todo__moves">
          <NuxtLink
            class="todo__action"
            :to="item.to"
          >
            {{ item.action }}
          </NuxtLink>
          <UiButton
            v-if="phone && cards.length > 1"
            variant="quiet"
            data-part="todo-next"
            @click="position = index + 1"
          >
            {{ t('dojo.articles.todo.next') }}
          </UiButton>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.todo {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.todo__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}

.todo h2 {
  margin: 0;
  font-size: var(--text-md);
}

.todo__position {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.todo__list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(19rem, 1fr));
  gap: var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}

.todo__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.todo__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  color: var(--color-action-text);
  background: var(--color-selected);
  border-radius: var(--radius-md);
}

.todo__mark--warning {
  color: var(--color-warning-line);
  background: var(--color-warning-bg);
}

.todo__words {
  flex: 1 1 10rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.todo__words h3 {
  margin: 0;
  font-family: inherit;
  font-size: var(--text-base);
  font-weight: 700;
}

.todo__words p {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.todo__moves {
  display: flex;
  flex: none;
  gap: var(--space-2);
}

.todo__action {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  color: var(--color-action-text);
  text-decoration: none;
  background: var(--color-surface);
  border: 1px solid var(--color-action-text);
  border-radius: var(--radius-md);
}

.todo__action:hover {
  background: var(--color-surface-sunken);
}

/* A phone: one card holds the title, the thing shown and the ways on. */
.todo--card {
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.todo--card .todo__list {
  grid-template-columns: minmax(0, 1fr);
}

.todo--card .todo__item {
  padding: 0;
  border: 0;
  box-shadow: none;
}

.todo--card .todo__moves {
  flex: 1 1 100%;
}
</style>
