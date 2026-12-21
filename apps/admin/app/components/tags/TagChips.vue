<script setup lang="ts">
import type { TagView } from '../../utils/tags';
import { UNKNOWN } from '../../utils/directory';
import UiChip from '../ui/UiChip.vue';

/**
 * Tags as chips (ADR-0091): the mark of its color, then its name, always as text (a name is free text and never HTML). An archived tag stays where it was applied, its mark hollow and its
 * name muted, with the word «archivada» for whoever does not see it. With `removable`, each chip has a button named for the tag it takes away. `compact` is the size of an inbox row, and `bare` leaves the mark and the name without the chip around them (ADR-0159 §3).
 * `inSight` is for a line that folds (`TagLine`): the chips after that many stay laid out, so they can be measured, and are hidden from everyone; each name then has the whole of it in its `title`.
 */
const props = withDefaults(defineProps<{ tags: readonly TagView[]; label: string; removable?: boolean; disabled?: boolean; compact?: boolean; bare?: boolean; inSight?: number }>(), { removable: false, disabled: false, compact: false, bare: false, inSight: undefined });
const emit = defineEmits<{ remove: [tagId: string] }>();
const { t } = useI18n();

const nameOf = (tag: TagView): string => tag.name ?? UNKNOWN;
</script>

<template>
  <ul
    v-if="props.tags.length > 0"
    class="tags"
    :class="{ 'tags--compact': compact, 'tags--bare': bare }"
    :aria-label="label"
  >
    <UiChip
      v-for="(tag, index) in props.tags"
      :key="tag.id"
      class="tags__chip"
      :class="{ 'tags__chip--archived': tag.archived, 'tags__chip--folded': inSight !== undefined && index >= inSight }"
      data-part="tag"
      :data-tag-id="tag.id"
      :remove-label="removable ? t('tags.remove', { name: nameOf(tag) }) : undefined"
      remove-part="remove-tag"
      :disabled="disabled"
      @remove="emit('remove', tag.id)"
    >
      <span
        class="tags__mark"
        :class="tag.color === null ? 'tags__mark--none' : `tags__mark--${tag.color}`"
        aria-hidden="true"
      />
      <span
        data-part="tag-name"
        :title="inSight === undefined ? undefined : nameOf(tag)"
      >{{ nameOf(tag) }}</span>
      <span
        v-if="tag.archived"
        class="sr-only"
      >{{ t('tags.archivedSuffix') }}</span>
    </UiChip>
  </ul>
</template>

<style scoped>
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.tags__chip :deep(.chip__label) {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.tags__chip--folded {
  visibility: hidden;
}

.tags--compact .tags__chip {
  min-height: 1.25rem;
  font-size: var(--text-xs);
}

.tags--bare,
.tags--bare .tags__chip {
  min-width: 0;
}

.tags--bare .tags__chip {
  min-height: 0;
  padding: 0;
  font-size: inherit;
  font-weight: 500;
  color: inherit;
  background: none;
  border: 0;
}

.tags--bare [data-part='tag-name'] {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The mark: a filled dot of the tag's color; a tag without color has a neutral one. An archived tag has a hollow dot and muted ink (the word is read out too). */
.tags__mark {
  flex: none;
  width: 0.5rem;
  height: 0.5rem;
  background: var(--tag-mark, var(--color-ink-muted));
  border: 1px solid var(--tag-mark, var(--color-ink-muted));
  border-radius: 50%;
}

.tags__mark--none { --tag-mark: var(--color-line-strong); }
.tags__mark--gray { --tag-mark: var(--color-tag-gray); }
.tags__mark--red { --tag-mark: var(--color-tag-red); }
.tags__mark--orange { --tag-mark: var(--color-tag-orange); }
.tags__mark--yellow { --tag-mark: var(--color-tag-yellow); }
.tags__mark--green { --tag-mark: var(--color-tag-green); }
.tags__mark--teal { --tag-mark: var(--color-tag-teal); }
.tags__mark--blue { --tag-mark: var(--color-tag-blue); }
.tags__mark--purple { --tag-mark: var(--color-tag-purple); }
.tags__mark--pink { --tag-mark: var(--color-tag-pink); }

.tags__chip--archived {
  color: var(--color-ink-muted);
}

.tags__chip--archived .tags__mark {
  background: transparent;
}
</style>
