<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onUpdated, ref, useId, useTemplateRef } from 'vue';
import type { TagView } from '../../utils/tags';
import UiButton from '../ui/UiButton.vue';
import TagChips from './TagChips.vue';

/**
 * Tags on one line, for a ticket that may have fifty of them with names of fifty characters: the ones that fit are in sight and the rest wait behind «+N más», which unfolds them in place.
 * Folded, a long name ends in an ellipsis (the whole of it in its `title`) and what does not fit is out of the Tab order and of a screen reader; unfolded, every name reads whole.
 */
const props = withDefaults(defineProps<{ tags: readonly TagView[]; label: string; removable?: boolean; disabled?: boolean }>(), { removable: false, disabled: false });
const emit = defineEmits<{ remove: [tagId: string] }>();
const { t } = useI18n();
const listId = useId();

const line = useTemplateRef<HTMLElement>('line');
const open = ref(false);
/** How many tags the first line takes; all of them until it is measured. */
const fit = ref(Infinity);
const folded = computed(() => Math.max(0, props.tags.length - fit.value));
const inSight = computed(() => (open.value ? props.tags.length : fit.value));

/** The list wraps under its first line, so the chips level with the first one are the ones that fit. Without the button the line has more room: when they all fit in the whole of it, it goes. */
function measure(): void {
  const list = line.value?.querySelector('ul');
  const chips = [...(list?.querySelectorAll<HTMLElement>('li') ?? [])];
  const first = chips[0];
  if (line.value === null || !list || first === undefined) return;
  const level = chips.filter((chip) => chip.offsetTop === first.offsetTop).length;
  const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
  const whole = chips.reduce((sum, chip) => sum + chip.offsetWidth + gap, -gap);
  const room = line.value.clientWidth;
  fit.value = room > 0 && whole <= room ? chips.length : level;
  if (fit.value >= chips.length) open.value = false; // nothing is folded any more, so the next tags start folded
}

let observer: ResizeObserver | undefined;
onMounted(() => {
  measure();
  void document.fonts?.ready.then(measure); // the names change width with the font of the panel
  if (line.value === null || typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(measure);
  observer.observe(line.value);
});
onUpdated(measure);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div
    ref="line"
    class="tag-line"
    :class="{ 'tag-line--open': open }"
  >
    <TagChips
      :id="listId"
      class="tag-line__list"
      :tags="tags"
      :label="label"
      :removable="removable"
      :disabled="disabled"
      :in-sight="inSight"
      @remove="(tagId) => emit('remove', tagId)"
    />
    <UiButton
      v-if="folded > 0"
      variant="link"
      class="tag-line__toggle"
      data-part="tags-toggle"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="listId"
      :aria-label="open ? t('tags.line.lessLabel') : t('tags.line.moreLabel', { count: folded })"
      @click="open = !open"
    >
      {{ open ? t('tags.line.less') : t('tags.line.more', { count: folded }) }}
    </UiButton>
  </div>
</template>

<style scoped>
.tag-line {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
}

/* One line of chips (28 px and their edges): what wraps under it takes no room, and is hidden chip by chip (`TagChips`). The margin keeps the ring of a button reached with the keyboard whole. */
.tag-line__list {
  position: relative;
  flex: 1;
  min-width: 0;
  max-height: calc(1.75rem + 2px);
  overflow: clip;
  overflow-clip-margin: var(--space-1);
}

.tag-line--open .tag-line__list {
  max-height: none;
}

.tag-line .tag-line__toggle {
  flex: none;
  min-height: calc(1.75rem + 2px); /* as high as a chip, so its words are level with the names */
  padding-block: 0;
  white-space: nowrap;
}

.tag-line :deep(li) {
  max-width: 100%;
}

.tag-line:not(.tag-line--open) :deep(li) {
  max-width: min(100%, 15rem);
}

.tag-line:not(.tag-line--open) :deep([data-part='tag-name']) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
