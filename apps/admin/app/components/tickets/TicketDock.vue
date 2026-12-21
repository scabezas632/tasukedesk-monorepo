<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { dockFrame } from '../../utils/ticket-dock';
import type { DockFrame, DockPlaces, DockRiding } from '../../utils/ticket-dock';
import StatusSeal from './StatusSeal.vue';

/**
 * The status seal and the number of the open ticket on their way from its header to its pinned bar, where they stay, small, while the conversation scrolls. The short subject joins them once the
 * header's own is under the bar, where there is room for it. The seal is stamped again as it lands. All of it is a picture of the header (`aria-hidden`): the header keeps the text.
 *
 * It goes right after the bar, straight inside the pane of the ticket: each piece is sticky there, so the browser moves it with the content and stops it in the bar without a frame of delay, and
 * the script only says how small it is and how far to the side. `riding` tells the pane which ones of the header to leave without ink while these stand in their place.
 */
defineProps<{ number: string; subject: string; category: StatusCategory; statusName: string }>();
const emit = defineEmits<{ riding: [riding: DockRiding] }>();

const still = useMediaQuery('(prefers-reduced-motion: reduce)');
const root = useTemplateRef<HTMLElement>('root');
const places = shallowRef<DockPlaces>();
const frame = shallowRef<DockFrame>();
const pressing = ref(false);

/** The places are read at every step and not kept: a subject being rewritten, a wrapped line or a note under «Derivar» moves them, and a ticket that is only scrolled has nothing to lay out again. */
function place(): void {
  const pane = root.value?.parentElement;
  const bar = pane?.querySelector('[data-part="bar"]');
  const slot = bar?.querySelector('[data-part="dock-slot"]');
  const seal = pane?.querySelector('header [data-part="seal"]');
  const number = pane?.querySelector('header [data-part="number"]');
  const title = pane?.querySelector('header :is(h2, form)');
  if (!pane || !bar || !slot || !seal || !number || !title) {
    frame.value = undefined;
    return;
  }
  const origin = pane.getBoundingClientRect();
  const [barBox, slotBox, sealBox, numberBox, titleBox] = [bar, slot, seal, number, title].map((element) => element.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect, DOMRect, DOMRect];
  const size = (seal as HTMLElement).offsetWidth || sealBox.width; // its box is wider than the seal: it is tilted
  places.value = {
    bar: { height: barBox.height, middle: slotBox.top + slotBox.height / 2 - barBox.top, left: slotBox.left - origin.left, right: slotBox.right - origin.left },
    seal: { x: sealBox.left + sealBox.width / 2 - origin.left, y: sealBox.top + sealBox.height / 2 - origin.top, size },
    number: { left: numberBox.left - origin.left, y: numberBox.top + numberBox.height / 2 - origin.top, width: numberBox.width, height: numberBox.height },
    title: { top: titleBox.top - origin.top, bottom: titleBox.bottom - origin.top },
  };
  // the bar is pinned, so what it has moved over the pane is what the ticket has scrolled, whoever scrolls it
  frame.value = dockFrame(places.value, Math.max(0, barBox.top - origin.top), still.value);
}

const riding = computed<DockRiding>(() => frame.value?.riding ?? 'none');
watch(riding, (value) => emit('riding', value));
watch(still, place);
/** Only a seal that was on its way lands: one that opens in the bar is already there. */
watch(
  () => (frame.value === undefined ? undefined : frame.value.docked),
  (docked, before) => {
    pressing.value = docked === true && before === false && !still.value;
  },
);

let observer: ResizeObserver | undefined;
onMounted(() => {
  place();
  window.addEventListener('scroll', place, { capture: true, passive: true }); // the scroll of the pane does not bubble
  void document.fonts?.ready.then(place);
  if (typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(place);
  for (const element of root.value?.parentElement?.querySelectorAll('[data-part="bar"], header') ?? []) observer.observe(element);
});
onBeforeUnmount(() => {
  window.removeEventListener('scroll', place, { capture: true });
  observer?.disconnect();
  if (riding.value !== 'none') emit('riding', 'none');
});

const px = (value: number): string => `${String(value)}px`;
const sealStyle = computed(() => {
  if (places.value === undefined || frame.value === undefined) return undefined;
  const { seal, bar } = places.value;
  return { '--stop': px(frame.value.seal.stop), '--left': px(seal.x), '--top': px(seal.y - bar.height), '--shift': px(frame.value.seal.shift), '--scale': frame.value.seal.scale, '--settled': frame.value.settled, '--size': px(seal.size) };
});
const numberStyle = computed(() => {
  if (places.value === undefined || frame.value === undefined) return undefined;
  const { number, bar } = places.value;
  return { '--stop': px(frame.value.number.stop), '--left': px(number.left), '--top': px(number.y - bar.height), '--shift': px(frame.value.number.shift), '--scale': frame.value.number.scale, '--actions': px(bar.right), '--edge': px(frame.value.number.edge) };
});
const subjectStyle = computed(() => {
  if (places.value === undefined || frame.value === undefined) return undefined;
  const { bar } = places.value;
  const { left, width, opacity } = frame.value.subject;
  return { '--stop': px(bar.middle), '--left': px(left), '--width': px(width), 'opacity': opacity };
});
</script>

<template>
  <div
    ref="root"
    class="dock"
    :class="{ 'dock--travelling': riding !== 'none' && frame?.docked === false }"
    aria-hidden="true"
  >
    <div
      v-if="frame?.seal.shown"
      class="dock__carrier"
      data-part="docked-seal"
      :style="sealStyle"
    >
      <span class="dock__seal"><span
        :class="{ dock__press: pressing }"
        @animationend.self="pressing = false"
      ><StatusSeal
        :category="category"
        :name="statusName"
        size="large"
        word="none"
      /></span></span>
    </div>
    <div
      v-if="frame?.number.shown"
      class="dock__carrier dock__carrier--number"
      :style="numberStyle"
    >
      <span
        class="dock__number"
        data-part="docked-number"
      >{{ number }}</span>
    </div>
    <div
      v-if="frame?.subject.shown"
      class="dock__carrier"
      :style="subjectStyle"
    >
      <span
        class="dock__subject"
        data-part="docked-subject"
      >{{ subject }}</span>
    </div>
  </div>
</template>

<style scoped>
/* Not a box: the pieces are sticky in the pane itself, from right after the bar to the end of the ticket. */
.dock {
  display: contents;
}

/* A line of no height that the browser moves with the content and stops in the bar; the piece it carries hangs from it, where the header has its own. Over the bar, and never in the way of a press. */
.dock__carrier {
  position: sticky;
  top: var(--stop);
  z-index: 2;
  flex: none;
  height: 0;
  pointer-events: none;
}

/* A menu opened from the bar in the first px of the scroll hangs over the seal and the number of the header: on their way they go behind it. In the bar they are clear of it. */
[data-part='bar']:has([data-part='more-actions'][aria-expanded='true']) + .dock--travelling .dock__carrier {
  z-index: 1;
}

/* On its way in, the number is still long: what reaches the actions of the bar goes behind them, as the header does, and it is whole again under the bar and once it is small. */
.dock__carrier--number {
  clip-path: polygon(0 -100vh, var(--actions) -100vh, var(--actions) var(--edge), 100% var(--edge), 100% 100vh, 0 100vh);
}

.dock__seal,
.dock__number,
.dock__subject {
  position: absolute;
  top: var(--top, 0);
  left: var(--left);
}

.dock__seal {
  display: block;
  width: var(--size);
  height: var(--size);
  margin: calc(var(--size) / -2) 0 0 calc(var(--size) / -2);
  transform: translateX(var(--shift)) scale(var(--scale));
}

.dock__seal > span {
  display: block;
}

/* From the header's seal to the seal of a row: the inner ring fades, the edge ends at 2 px, the tilt at -5° and the kanji a little larger, all of it said before the scale. */
.dock__seal :deep(.seal) {
  --seal-diameter: var(--size);
  --seal-tilt: calc(-7deg + 2deg * var(--settled));
  --ring: calc((1 - var(--settled)) * 100%);
  display: flex;
}

.dock__seal :deep(.seal__stamp) {
  border-width: calc(3px + (2px * 72 / 28 - 3px) * var(--settled));
  box-shadow:
    inset 0 0 0 3px color-mix(in srgb, var(--color-surface) var(--ring), transparent),
    inset 0 0 0 4.5px color-mix(in srgb, var(--seal-color) var(--ring), transparent);
}

.dock__seal :deep(.seal__kanji) {
  font-size: calc(var(--seal-diameter) * (0.5 + 0.12 * var(--settled)));
}

.dock__number {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: 1.1;
  white-space: nowrap;
  transform: translate(var(--shift), -50%) scale(var(--scale));
  transform-origin: 0 50%;
}

.dock__subject {
  max-width: var(--width);
  overflow: hidden;
  font-size: var(--text-sm);
  line-height: 1.25rem;
  color: var(--color-ink-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
  transform: translateY(-50%);
}

/* The hanko is pressed on the bar as it lands: the same press as a change of status, around the seal as it is there. */
.dock__press {
  animation: land var(--motion-stamp) var(--ease);
}

@media (prefers-reduced-motion: reduce) {
  .dock__press {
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
