<script setup lang="ts">
import { computed } from 'vue';
import { usePanelTasu } from '../../composables/usePanelTasu';
import { problemMessageKey } from '../../utils/problem';
import UiTasu from './UiTasu.vue';
import type { TasuPose } from '../../utils/tasu';
import { tasuLineKey } from '../../utils/tasu-words';
import type { TasuMoment } from '../../utils/tasu-words';

/**
 * Loading, empty and error in one voice. An error is always a sentence chosen by its API code (never `title` or `detail`), on the red error ground with its edge, never the color alone. A page-level state can
 * carry Tasu (`pose`) for the key moments: the art is decorative, the title and the sentence beside it are the message.
 * An empty state is a deliberate state, not missing content: a white card (the `.cfg-card` surface) with Tasu resting unless the page names another pose. A pose the page names is a key moment and
 * gets the large stage; the default one stays smaller. `compact` keeps an empty state plain (no card, no Tasu) where a card would nest in a row, a cell or a short list.
 * `moment`: Tasu adds a line of its category under the message (ADR-0190), only in an empty state that shows Tasu. The page names it, so a screen the agent may not use never jokes by accident.
 */
const props = defineProps<{ kind: 'loading' | 'empty' | 'error'; title?: string; description?: string; code?: string; pose?: TasuPose; moment?: TasuMoment; compact?: boolean }>();
const { t, te } = useI18n();

const message = computed(() => (props.kind === 'error' ? t(problemMessageKey(props.code ?? 'UNKNOWN', (key) => te(key))) : (props.description ?? '')));
const card = computed(() => props.kind === 'empty' && !props.compact);
const art = computed(() => props.pose !== undefined || card.value);
/** The stage (a pose the page chose) keeps Tasu large; the default resting Tasu of a card is smaller, so the message still leads. */
const artHeight = computed(() => (props.kind !== 'empty' ? undefined : props.pose ? '12rem' : '7.5rem'));
const { category } = usePanelTasu();
const openedOn = new Date(); // read once: the line of the day this state appeared, not a clock
const line = computed(() => (props.moment === undefined || !card.value ? undefined : tasuLineKey(category.value, props.moment, openedOn)));
</script>

<template>
  <div
    class="state"
    :class="[`state--${kind}`, { 'state--pose': art, 'state--card': card, 'state--stage': pose && kind === 'empty' }]"
    :role="kind === 'error' ? 'alert' : kind === 'loading' ? 'status' : undefined"
    :aria-busy="kind === 'loading' ? 'true' : undefined"
  >
    <UiTasu
      v-if="art"
      :pose="pose ?? 'resting'"
      :height="artHeight"
    />
    <div class="state__body">
      <p
        v-if="title"
        class="state__title"
      >{{ title }}</p>
      <p
        v-if="message"
        class="state__text"
      >{{ message }}</p>
      <p
        v-if="line"
        class="state__line"
        data-part="tasu-line"
      >{{ t(line) }}</p>
      <div
        v-if="$slots.actions"
        class="state__actions"
      >
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-5);
  padding: var(--space-5) var(--space-4);
  max-inline-size: 36rem;
}

.state__body {
  display: grid;
  flex: 1 1 14rem;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.state__title {
  font-family: var(--font-title);
  font-size: var(--text-lg);
  font-weight: 800;
}

.state__text {
  color: var(--color-ink-muted);
}

/* What Tasu adds: in the planner face of its speech bubble on the sign-in, so it is heard as Tasu and never as the message. */
.state__line {
  font-family: var(--font-planner);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.state--error {
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-md);
}

/* An empty state is a white card on the canvas, as wide as its container, Tasu above the centered message. */
.state--card {
  flex-direction: column;
  justify-content: center;
  max-inline-size: none;
  padding: var(--space-5);
  text-align: center;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.state--card .state__body {
  flex: 0 1 auto;
  justify-items: center;
  max-inline-size: 28rem;
}

.state--card .state__actions {
  justify-content: center;
}

/* An empty page with Tasu is a small stage: Tasu large and centered with the message under it. It is still a working page (filters and the way on stay in reach), not a splash. */
.state--stage {
  flex-direction: column;
  justify-content: center;
  max-inline-size: none;
  padding-block: var(--space-7);
  text-align: center;
}

.state--stage .state__body {
  flex: 0 1 auto;
  justify-items: center;
  max-inline-size: 28rem;
}

.state--error .state__text {
  color: var(--color-ink);
  font-weight: 600;
}

.state__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
