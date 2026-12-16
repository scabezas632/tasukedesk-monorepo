<script setup lang="ts">
import { computed } from 'vue';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { QueueTicket } from '../../utils/escalations';
import ListItemTags from '../tags/ListItemTags.vue';

/**
 * ADR-0155: the topic of the ticket an escalation is shown by (its whole path, «Facturación › Cobros», named from the directory of the escalation's product; a dash for one it cannot name) and its tags, for the
 * row of the table and the card of the board. Only the ticket's own tags: a list of escalations carries nothing of the customer, so not the tags of their company. Nothing at all when the ticket has neither, or
 * cannot be read.
 */
const props = defineProps<{ ticket: QueueTicket | null; lookup: Lookup }>();
const { t } = useI18n();

const topicId = computed(() => props.ticket?.topicId ?? null);
const topicText = computed(() => (topicId.value === null ? null : cellText(topicId.value, props.lookup.topicPath(topicId.value)?.join(t('common.pathSeparator')))));
const tagIds = computed(() => props.ticket?.tagIds ?? []);
</script>

<template>
  <div
    v-if="topicText !== null || tagIds.length > 0"
    class="marks"
    data-part="ticket-marks"
  >
    <span
      v-if="topicText !== null"
      class="marks__topic"
      data-part="topic"
      :title="topicText"
    ><span class="sr-only">{{ t('escalations.queue.topic') }}</span> {{ topicText }}</span>
    <ListItemTags
      :tag-ids="tagIds"
      :lookup="lookup"
    />
  </div>
</template>

<style scoped>
/* One line under what the ticket is about: the topic gives way with an ellipsis, the tags wrap under it when they do not fit. */
.marks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
  white-space: normal;
}

.marks__topic {
  overflow: hidden;
  min-width: 0;
  max-width: 100%;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
