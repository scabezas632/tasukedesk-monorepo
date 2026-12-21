<script setup lang="ts">
import { computed } from 'vue';
import type { Lookup } from '../../utils/directory';
import { topicPathText } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import FirstTag from '../tags/FirstTag.vue';

/**
 * What the ticket of an escalation is about, on one line of its row and of its card (ADR-0155, ADR-0161 §2): the product where the list mixes several, the topic (its whole path, a dash for one the directory
 * cannot name) and its tags, the first and how many more. Only the ticket's own tags: a list of escalations carries nothing of the customer (golden rule 7), so not the tags of their company.
 */
const props = defineProps<{ ticket: QueueTicket | null; lookup: Lookup; product?: string | undefined }>();
const { t } = useI18n();
const topic = computed(() => topicPathText(props.ticket, props.lookup, t('common.pathSeparator')));
</script>

<template>
  <span
    v-if="product !== undefined || topic !== undefined"
    class="about"
  ><span
    v-if="product !== undefined"
    data-part="product"
    :title="product"
  >{{ product }}</span><template v-if="product !== undefined && topic !== undefined"> · </template><span
    v-if="topic !== undefined"
    data-part="topic"
    :title="topic"
  ><span class="sr-only">{{ t('escalations.queue.topic') }}</span> {{ topic }}</span></span>
  <FirstTag
    class="about__tag"
    :tag-ids="ticket?.tagIds ?? []"
    :lookup="lookup"
  />
</template>

<style scoped>
/* The words give way first, with an ellipsis, then the tag. */
.about {
  flex: 0 3 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.about__tag {
  flex: 0 1 auto;
}
</style>
