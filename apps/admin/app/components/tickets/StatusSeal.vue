<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import { sealOf } from '../../utils/seal';

/**
 * The status of a ticket as a hanko seal: a round stamp in the color of its category with the kanji cut in it (新 進 待 止 済 閉), and the status name, which is the accessible text. The kanji is decoration
 * (aria-hidden). When the status changes the seal is stamped again: a 160 ms press that settles into the paper, and nothing at all under prefers-reduced-motion. `large` is the hanko of the ticket header, where
 * the word is read in the facts beside it; `word` decides where the name is drawn: `beside` the seal, `below` it, `hidden` (still read by assistive technology), or `none`: the small mark of an option, whose own
 * word says the status. That mark holds no text at all, its kanji is generated content, so the text of the option stays its name.
 */
const props = withDefaults(defineProps<{ category: StatusCategory; name: string; size?: 'row' | 'large'; word?: 'beside' | 'below' | 'hidden' | 'none'; showCategory?: boolean }>(), { size: 'row', word: 'beside', showCategory: false });
const { t } = useI18n();

const seal = computed(() => sealOf(props.category));
const stamping = ref(false);
const categoryLabel = computed(() => t(`tickets.category.${props.category}`));
/** The category is said when the status is not called like it. The kanji is decoration and a title is not read by touch, so it is text: visually hidden in a row, in sight in the header (`showCategory`). */
const categoryText = computed(() => (props.word === 'none' || categoryLabel.value === props.name ? undefined : props.showCategory ? categoryLabel.value : `, ${t('tickets.seal.category', { category: categoryLabel.value })}`));
const reducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// A change of status (not the first render: a list of fifty rows does not stamp itself) presses the seal again. Removing the class first lets a second change restart the animation.
watch(
  () => `${props.category}|${props.name}`,
  async () => {
    stamping.value = false;
    if (reducedMotion()) return; // nothing moves: the seal just shows its new status
    await nextTick();
    stamping.value = true;
  },
);
</script>

<template>
  <span
    class="seal"
    :class="[`seal--${seal.tone}`, `seal--${size}`, `seal--word-${word}`]"
  >
    <span
      class="seal__stamp"
      :class="{ 'seal__stamp--press': stamping }"
      data-part="seal"
      aria-hidden="true"
      @animationend="stamping = false"
    ><span
      v-if="word === 'none'"
      class="seal__kanji"
      :data-kanji="seal.kanji"
    /><span
      v-else
      class="seal__kanji"
    >{{ seal.kanji }}</span></span>
    <span
      v-if="word !== 'none'"
      class="seal__word"
      :class="{ 'sr-only': word === 'hidden' }"
      data-part="status"
    >{{ name }}</span>
    <span
      v-if="categoryText !== undefined"
      class="seal__category"
      :class="{ 'sr-only': !showCategory }"
      data-part="category"
    >{{ categoryText }}</span>
  </span>
</template>

<style scoped>
.seal {
  --seal-color: var(--seal-open);
  --seal-diameter: 1.75rem;
  --seal-tilt: -5deg;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  color: var(--color-ink);
}

.seal--new {
  --seal-color: var(--seal-new);
}

.seal--open {
  --seal-color: var(--seal-open);
}

.seal--waiting {
  --seal-color: var(--seal-waiting);
}

.seal--hold {
  --seal-color: var(--seal-hold);
}

.seal--solved {
  --seal-color: var(--seal-solved);
}

.seal--closed {
  --seal-color: var(--seal-closed);
}

.seal--large {
  --seal-diameter: 4.5rem;
  --seal-tilt: -7deg;
}

.seal--word-none {
  --seal-diameter: 1.375rem;
}

.seal__kanji[data-kanji]::before {
  content: attr(data-kanji);
  content: attr(data-kanji) / '';
}

.seal--word-below {
  flex-direction: column;
  gap: var(--space-1);
}

.seal__stamp {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--seal-diameter);
  height: var(--seal-diameter);
  color: var(--seal-color);
  /* Ink on paper: a ring, a thin inner ring and a faint wash of the same color. */
  background: color-mix(in srgb, var(--seal-color) calc(var(--seal-tint) * 100%), var(--color-surface));
  border: 2px solid var(--seal-color);
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--color-surface), inset 0 0 0 3px var(--seal-color);
  transform: rotate(var(--seal-tilt));
}

/* In a row the seal is small: a single ring and a wash leave the kanji room to be read. */
.seal--row .seal__stamp {
  box-shadow: none;
}

.seal--row .seal__kanji {
  font-size: calc(var(--seal-diameter) * 0.62);
}

.seal--large .seal__stamp {
  border-width: 3px;
  box-shadow: inset 0 0 0 3px var(--color-surface), inset 0 0 0 4.5px var(--seal-color);
}

.seal__stamp--press {
  animation: stamp var(--motion-stamp) var(--ease);
}

.seal__kanji {
  font-family: var(--font-planner);
  font-size: calc(var(--seal-diameter) * 0.5);
  font-weight: 600;
  line-height: 1;
}

.seal__word {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--seal-color); /* the word is scanned like the stamp: same color, 4.5:1 on every ground of a row (tokens.css) */
}

.seal__category {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.seal--word-below .seal__category {
  text-align: center;
}

.seal--word-below .seal__word {
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere; /* a word longer than the column of the seal breaks instead of being cut */
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

@media (prefers-reduced-motion: reduce) {
  .seal__stamp--press {
    animation: none;
  }
}

@keyframes stamp {
  from {
    transform: scale(1.1) rotate(calc(var(--seal-tilt) - 5deg));
  }

  to {
    transform: scale(1) rotate(var(--seal-tilt));
  }
}
</style>
