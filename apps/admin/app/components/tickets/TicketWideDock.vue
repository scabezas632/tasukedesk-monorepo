<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { wideDockFrame } from '../../utils/ticket-dock';
import type { WideDockFrame } from '../../utils/ticket-dock';
import StatusSeal from './StatusSeal.vue';

/**
 * The start of the bar of a widened ticket: its status seal, its number and its short subject, each one from the moment the header's own is scrolled out of the side column (`column`, its id).
 * The header is at the other end of the screen, so nothing travels as in the side pane (`TicketDock`): the seal and the number come up in their place as fast as their own leave, the seal is
 * stamped once it is whole, and the subject comes after them. All of it is a picture of the header (`aria-hidden`): the header keeps the text.
 */
const props = defineProps<{ column: string; number: string; subject: string; category: StatusCategory; statusName: string }>();

const NOTHING: WideDockFrame = { seal: 0, subject: 0 };
const still = useMediaQuery('(prefers-reduced-motion: reduce)');
const frame = shallowRef<WideDockFrame>();
const pressing = ref(false);

/** Read at every step and not kept, as in `TicketDock`: a subject being rewritten or a wrapped line moves what is under it. */
function place(): void {
  const side = document.getElementById(props.column);
  const seal = side?.querySelector('header [data-part="seal"]');
  const title = side?.querySelector('header :is(h2, form)');
  frame.value = side && seal && title ? wideDockFrame({ edge: side.getBoundingClientRect().top, seal: seal.getBoundingClientRect(), title: title.getBoundingClientRect() }, still.value) : NOTHING;
}

watch(still, place);
/** Only a seal that was on its way in is stamped: one that opens in the bar is already there. */
watch(
  () => (frame.value === undefined ? undefined : frame.value.seal === 1),
  (whole, before) => {
    pressing.value = whole === true && before === false && !still.value;
  },
);

let observer: ResizeObserver | undefined;
onMounted(() => {
  place();
  window.addEventListener('scroll', place, { capture: true, passive: true }); // the scroll of the column does not bubble
  void document.fonts?.ready.then(place);
  const header = document.getElementById(props.column)?.querySelector('header');
  if (!header || typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(place);
  observer.observe(header);
});
onBeforeUnmount(() => {
  window.removeEventListener('scroll', place, { capture: true });
  observer?.disconnect();
});
</script>

<template>
  <div
    class="wide-dock"
    aria-hidden="true"
  >
    <div
      v-if="frame && frame.seal > 0"
      class="wide-dock__pair"
      :style="{ '--in': frame.seal }"
    >
      <span
        class="wide-dock__seal"
        :class="{ 'wide-dock__press': pressing }"
        data-part="docked-seal"
        @animationend.self="pressing = false"
      ><StatusSeal
        :category="category"
        :name="statusName"
        word="none"
      /></span>
      <span
        class="wide-dock__number"
        data-part="docked-number"
      >{{ number }}</span>
    </div>
    <span
      v-if="frame && frame.subject > 0"
      class="wide-dock__subject"
      data-part="docked-subject"
      :style="{ '--in': frame.subject }"
    >{{ subject }}</span>
  </div>
</template>

<style scoped>
/* One row of the bar, in line with the text of the conversation under it. What is coming up is cut at the edges of the row, never over the conversation. */
.wide-dock {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;
  height: var(--tap);
  padding-inline: var(--space-2) var(--space-3);
  overflow: hidden;
}

.wide-dock__pair {
  display: flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
  opacity: var(--in);
  transform: translateY(calc((1 - var(--in)) * 1rem));
}

.wide-dock__seal {
  display: block;
}

/* The seal of a row, at its size there: `none` alone would make it the smaller mark of an option. */
.wide-dock__seal :deep(.seal) {
  --seal-diameter: 1.75rem;
  display: flex;
}

.wide-dock__number {
  font-family: var(--font-title);
  font-size: 0.9375rem;
  font-weight: 800;
  line-height: 1.25rem;
  white-space: nowrap;
}

.wide-dock__subject {
  min-width: 0;
  overflow: hidden;
  font-size: var(--text-sm);
  line-height: 1.25rem;
  color: var(--color-ink-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: var(--in);
  transform: translateY(calc((1 - var(--in)) * 0.625rem));
}

/* The same press as where the seal lands in the bar of the side pane (`TicketDock`). */
.wide-dock__press {
  animation: land var(--motion-stamp) var(--ease);
}

@media (prefers-reduced-motion: reduce) {
  .wide-dock__press {
    animation: none;
  }
}

@keyframes land {
  from {
    transform: scale(1.1) rotate(-5deg);
  }

  to {
    transform: none;
  }
}
</style>
