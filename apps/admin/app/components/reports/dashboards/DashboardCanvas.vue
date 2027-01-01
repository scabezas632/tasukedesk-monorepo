<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import type { ReportCardDefinition, ReportCardResult } from '@tasuke/sdk';
import { useCardArranging } from '../../../composables/useCardArranging';
import { computedBy, triedOf } from '../../../utils/report-draft';
import type { DraftCard } from '../../../utils/report-draft';
import { arranged, CARD_EDGES, changedBy, GRID_COLUMNS, gridStyle, inReadingOrder, leastSize, placeStyle } from '../../../utils/report-layout';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiMenu from '../../ui/UiMenu.vue';
import DashboardCard from './DashboardCard.vue';

/**
 * The dashboard while it is edited (ADR-0192 §1): the same cards with their figures, on the same grid, which is never drawn. A card is dragged from anywhere on it and changes its size by any edge or
 * corner; a dashed box says where it will land. The arrows do the same a cell at a time (with Shift, the size), and so do the buttons of its menu. Each change is given whole (`arrange`) with the words
 * that tell it. Where the cards go one under the other there is nowhere to move them, and only their menu is left. `fresh` is the card that was just added.
 */
const props = defineProps<{ cards: readonly DraftCard[]; days: number; productIds: readonly string[]; fresh?: string | undefined; preview: (card: ReportCardDefinition) => Promise<ReportCardResult> }>();
const emit = defineEmits<{ arrange: [cards: readonly DraftCard[], words: string]; edit: [card: DraftCard]; drop: [card: DraftCard] }>();
const { t } = useI18n();
const say = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.dashboards.editor.${key}`, params);
const hint = useId();

/** Rows free under the last card: some to let a card go on, more once one is held. */
const [BELOW, BELOW_HELD] = [1, 8];
const WIDE = 46;
const frame = useTemplateRef<HTMLElement>('frame');
const grid = useTemplateRef<HTMLElement>('grid');
const wide = ref(true);
let watching: ResizeObserver | undefined;
onMounted(() => {
  if (frame.value === null || typeof ResizeObserver === 'undefined') return;
  watching = new ResizeObserver(([entry]) => void (wide.value = (entry?.contentRect.width ?? 0) >= WIDE * (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16)));
  watching.observe(frame.value);
});
onBeforeUnmount(() => watching?.disconnect());

const spoken = ({ title }: DraftCard, what: 'move' | 'size', { x, y, w, h }: DraftCard['place']): string =>
  what === 'move' ? say('movedTo', { name: title, column: x + 1, row: y + 1 }) : say('sizedTo', { name: title, width: w, columns: GRID_COLUMNS, height: h });
const give = (cards: readonly DraftCard[], key: string, what: 'move' | 'size'): void => {
  const card = cards.find((one) => one.key === key);
  if (card !== undefined) emit('arrange', cards, spoken(card, what, card.place));
};
const { held, shown, press, isPressed } = useCardArranging({
  grid,
  cards: () => props.cards,
  covered: () => Math.max(0, frame.value?.closest('[data-editor]')?.querySelector('[data-editor-head]')?.getBoundingClientRect().bottom ?? 0),
  done: (cards, key, edge) => give(cards, key, edge === '' ? 'move' : 'size'),
});
function take(card: DraftCard, event: PointerEvent): void {
  // What is in the menu of the card is pressed, not dragged.
  if (wide.value && event.target instanceof Element && event.target.closest('.menu') === null) press(card, '', event);
}

const openMenu = ref<string>();
const withPad = ref(false);
/** The cards are read from the top, and so they are in the page. They are put in that order again once a change is over: moving what has the focus, or a menu open, would take it away. */
const order = ref(inReadingOrder(props.cards).map(({ key }) => key));
watch([() => props.cards, openMenu], async () => {
  if (openMenu.value !== undefined) return;
  const focused = document.activeElement;
  order.value = inReadingOrder(props.cards).map(({ key }) => key);
  await nextTick();
  if (focused instanceof HTMLElement && focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
});
const listed = computed(() => {
  const rank = (key: string): number => (order.value.includes(key) ? order.value.indexOf(key) : order.value.length);
  return [...(shown.value ?? props.cards)].sort((a, b) => rank(a.key) - rank(b.key));
});
const px = (value: number): string => `${value}px`;
const styleOf = ({ key, place }: DraftCard): Record<string, string | number> => {
  const drawn = held.value?.key === key ? held.value.drawn : undefined;
  return { ...placeStyle(place), ...(drawn === undefined ? {} : { insetInlineStart: px(drawn.x), insetBlockStart: px(drawn.y), inlineSize: px(drawn.w), blockSize: px(drawn.h) }) };
};
/** Without the card that is held: with it the page would never end. */
const gridRows = computed(() => {
  const key = held.value?.key;
  return key === undefined ? gridStyle(props.cards, BELOW) : gridStyle([...props.cards, ...listed.value.filter((card) => card.key !== key)], BELOW_HELD);
});

const cellOf = (key: string): HTMLElement | undefined => [...(grid.value?.querySelectorAll<HTMLElement>('[data-part="canvas-card"]') ?? [])].find((cell) => cell.dataset.key === key);
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const step = (card: DraftCard, what: 'move' | 'size', by: readonly [number, number]): void => give(arranged(props.cards, card.key, changedBy(card.place, what, by, leastSize(card.shape))), card.key, what);
async function onKey(card: DraftCard, event: KeyboardEvent): Promise<void> {
  const by = ARROWS[event.key];
  if (by === undefined || !wide.value || event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  step(card, event.shiftKey ? 'size' : 'move', by);
  await nextTick();
  cellOf(card.key)?.scrollIntoView({ block: 'nearest' });
}

const PAD = [
  { what: 'move', steps: [['left', [-1, 0], 'arrow-left'], ['up', [0, -1], 'arrow-up'], ['down', [0, 1], 'arrow-down'], ['right', [1, 0], 'arrow-right']] },
  { what: 'size', steps: [['narrower', [-1, 0], undefined], ['wider', [1, 0], undefined], ['shorter', [0, -1], undefined], ['taller', [0, 1], undefined]] },
] as const;
const menus = new Map<string, { fit: () => void }>();
const keepMenu = (key: string, menu: unknown): void => void (menu === null ? menus.delete(key) : menus.set(key, menu as { fit: () => void }));
function onMenu(key: string, open: boolean): void {
  withPad.value = false;
  if (open) openMenu.value = key;
  else if (openMenu.value === key) openMenu.value = undefined;
}
async function showPad(key: string): Promise<void> {
  withPad.value = true;
  await nextTick();
  menus.get(key)?.fit();
  cellOf(key)?.querySelector<HTMLElement>('[data-part="pad-left"]')?.focus();
}

/** To the menu of a card, and the card in sight: one that was just added, or whose form was closed. */
async function focusOn(key: string): Promise<void> {
  await nextTick();
  const cell = cellOf(key);
  cell?.scrollIntoView({ block: 'nearest' });
  cell?.querySelector<HTMLElement>('[data-part="card-menu"]')?.focus({ preventScroll: true });
}
defineExpose({ focusOn });
</script>

<template>
  <div
    ref="frame"
    class="dash-grid canvas"
    :class="{ 'canvas--wide': wide }"
  >
    <p
      :id="hint"
      class="sr-only"
    >
      {{ say('keysHint') }}
    </p>
    <div
      ref="grid"
      class="dash-grid__cells"
      :style="gridRows"
      @contextmenu="isPressed() && $event.preventDefault()"
    >
      <div
        v-for="card in listed"
        :key="card.key"
        class="dash-grid__cell canvas__card"
        :class="{ 'canvas__card--held': held?.key === card.key, 'canvas__card--fresh': fresh === card.key }"
        :style="styleOf(card)"
        data-part="canvas-card"
        :data-key="card.key"
        role="group"
        :tabindex="wide ? 0 : undefined"
        :aria-label="card.title"
        :aria-describedby="wide ? hint : undefined"
        @pointerdown="take(card, $event)"
        @keydown="onKey(card, $event)"
      >
        <DashboardCard
          :card="triedOf(card)"
          :load="() => preview(triedOf(card))"
          :load-key="computedBy(card, days, productIds)"
          preview
          arranging
        >
          <template #actions>
            <UiMenu
              :ref="(menu) => keepMenu(card.key, menu)"
              variant="icon"
              part="card-menu"
              haspopup="menu"
              panel-role="menu"
              layer
              focus-on-open
              :open="openMenu === card.key"
              :label="t('config.moreActionsOf', { name: card.title })"
              @update:open="onMenu(card.key, $event)"
            >
              <template #trigger>
                <span aria-hidden="true">⋯</span>
              </template>
              <template #default="{ choose }">
                <div
                  v-if="withPad"
                  class="canvas__pad"
                >
                  <div
                    v-for="{ what, steps } in PAD"
                    :key="what"
                    role="group"
                    :aria-label="say(`pad.${what}`)"
                  >
                    <span aria-hidden="true">{{ say(`pad.${what}`) }}</span>
                    <div class="canvas__steps">
                      <UiButton
                        v-for="[name, by, icon] in steps"
                        :key="name"
                        :variant="icon ? 'icon' : 'secondary'"
                        role="menuitem"
                        :data-part="`pad-${name}`"
                        :aria-label="icon ? say(`pad.${name}`) : undefined"
                        @click="step(card, what, by)"
                      >
                        <UiIcon
                          v-if="icon"
                          :name="icon"
                        />
                        <template v-else>
                          {{ say(`pad.${name}`) }}
                        </template>
                      </UiButton>
                    </div>
                  </div>
                </div>
                <div
                  v-else
                  class="menu__items"
                >
                  <UiButton
                    variant="quiet"
                    role="menuitem"
                    data-part="card-edit"
                    @click="choose(() => emit('edit', card))"
                  >
                    {{ say('edit') }}
                  </UiButton>
                  <UiButton
                    v-if="wide"
                    variant="quiet"
                    role="menuitem"
                    data-part="card-arrange"
                    @click="showPad(card.key)"
                  >
                    {{ say('arrange') }}
                  </UiButton>
                  <UiButton
                    variant="quiet"
                    role="menuitem"
                    data-part="card-drop"
                    @click="choose(() => emit('drop', card))"
                  >
                    {{ say('drop') }}
                  </UiButton>
                </div>
              </template>
            </UiMenu>
          </template>
        </DashboardCard>
        <template v-if="wide">
          <span
            v-for="edge in CARD_EDGES"
            :key="edge"
            class="canvas__edge"
            :class="[`canvas__edge--${edge}`, { 'canvas__edge--corner': edge.length === 2 }]"
            :data-edge="edge"
            aria-hidden="true"
            @pointerdown.stop="press(card, edge, $event)"
          />
        </template>
      </div>
      <div
        v-if="held"
        class="dash-grid__cell canvas__landing"
        :style="placeStyle(held.spot)"
        data-part="landing"
        aria-hidden="true"
      />
    </div>
  </div>
</template>

<style scoped>
.canvas__card :deep(.dash-card) {
  border-color: var(--color-line-strong);
}

.canvas__card--fresh :deep(.dash-card) {
  border-color: var(--color-action-text);
}

.canvas--wide .canvas__card {
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  border-radius: var(--radius-card);
  scroll-margin-block: 6rem var(--space-5);
  transition-duration: var(--motion-pane);
  transition-property: inset, inline-size, block-size;
  transition-timing-function: var(--ease);
}

.canvas--wide .canvas__card:hover :deep(.dash-card) {
  border-color: var(--color-action-text);
}

.canvas--wide .canvas__card--held {
  z-index: 5;
  cursor: grabbing;
  transition: none;
}

.canvas__card--held :deep(.dash-card) {
  border-color: var(--color-action-text);
  box-shadow: var(--shadow-pop);
}

/* The only thing that is ever seen of the grid: the cells the card will have. */
.canvas__landing {
  z-index: 0;
  pointer-events: none;
  background: color-mix(in srgb, var(--color-action-text) 12%, transparent);
  border: 2px dashed var(--color-action-text);
  border-radius: var(--radius-card);
}

/* They reach over the gap, so that an edge is easy to take without being drawn. */
.canvas__edge {
  position: absolute;
  z-index: 1;
  touch-action: none;
}

.canvas__edge--l,
.canvas__edge--r {
  inset-block: 1.25rem;
  inline-size: 0.875rem;
  cursor: ew-resize;
}

.canvas__edge--t,
.canvas__edge--b {
  inset-inline: 1.25rem;
  block-size: 0.875rem;
  cursor: ns-resize;
}

.canvas__edge--corner {
  inline-size: 1.625rem;
  block-size: 1.625rem;
}

.canvas__edge--tl,
.canvas__edge--br {
  cursor: nwse-resize;
}

.canvas__edge--tr,
.canvas__edge--bl {
  cursor: nesw-resize;
}

.canvas__edge--l,
.canvas__edge--tl,
.canvas__edge--bl {
  inset-inline-start: -0.5rem;
}

.canvas__edge--r,
.canvas__edge--tr,
.canvas__edge--br {
  inset-inline-end: -0.5rem;
}

.canvas__edge--t,
.canvas__edge--tl,
.canvas__edge--tr {
  inset-block-start: -0.5rem;
}

.canvas__edge--b,
.canvas__edge--bl,
.canvas__edge--br {
  inset-block-end: -0.5rem;
}

/* A corner is drawn inside the card, so that whoever looks for how to change its size finds it. */
.canvas__edge--corner::after {
  position: absolute;
  inline-size: 0.625rem;
  block-size: 0.625rem;
  content: '';
  border: 0 solid var(--color-ink-muted);
  opacity: 0.6;
}

.canvas__card:is(:hover, :focus-visible, .canvas__card--held) .canvas__edge--corner::after {
  border-color: var(--color-action-text);
  opacity: 1;
}

.canvas__edge--tl::after {
  inset: 0.75rem auto auto 0.75rem;
  border-width: 2px 0 0 2px;
  border-start-start-radius: 6px;
}

.canvas__edge--tr::after {
  inset: 0.75rem 0.75rem auto auto;
  border-width: 2px 2px 0 0;
  border-start-end-radius: 6px;
}

.canvas__edge--bl::after {
  inset: auto auto 0.75rem 0.75rem;
  border-width: 0 0 2px 2px;
  border-end-start-radius: 6px;
}

.canvas__edge--br::after {
  inset: auto 0.75rem 0.75rem auto;
  border-width: 0 2px 2px 0;
  border-end-end-radius: 6px;
}

.canvas__pad {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
}

.canvas__steps {
  display: flex;
  gap: var(--space-1);
  margin-block-start: var(--space-1);
}

.canvas__pad > :last-child .canvas__steps {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
</style>
