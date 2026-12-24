<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Topic, TopicUsages } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0115 §2: deleting a topic. It opens by reading where the topic is used: tickets and subtopics block it (then it only closes, or goes on to archive an active topic); quick replies,
 * rules, the survey, the aliases of product groups (ADR-0116 §10) and the articles of Dojo (ADR-0170 §1) lose it, and the rules that do are paused, which it says before anything is sent. The API
 * decides; its refusal is said in words.
 */
const props = defineProps<{ topic: Topic | undefined; loadUsages: (topicId: string) => Promise<TopicUsages>; submit: SubmitAction }>();
const emit = defineEmits<{ close: []; archive: [topic: Topic] }>();
const { t, te } = useI18n();

const usages = ref<TopicUsages>();
const loadError = ref<string>();
const action = useDialogAction(props.submit);

// A reading that answers after the dialog moved on to another topic (or closed) is dropped.
let reading = 0;
watch(
  () => props.topic?.id,
  async (topicId) => {
    const turn = ++reading;
    usages.value = undefined;
    loadError.value = undefined;
    action.reset();
    if (topicId === undefined) return;
    try {
      const read = await props.loadUsages(topicId);
      if (turn === reading) usages.value = read;
    } catch (error) {
      if (turn === reading) loadError.value = problemCode(error);
    }
  },
  { immediate: true },
);

// ADR-0116 §10: the aliases of product groups that point to the topic go with it; the rules that name them come in `automationRules` and are paused too.
const groupAliases = computed(() => usages.value?.groupAliases ?? []);
const blocked = computed(() => usages.value !== undefined && (usages.value.tickets.count > 0 || usages.value.children.length > 0));
/** ADR-0170 §1: how many articles name it; an API from before the articles says nothing. */
const articles = computed(() => usages.value?.articles ?? 0);
const unused = computed(() => {
  const read = usages.value;
  return read !== undefined && !blocked.value && read.cannedResponses.length === 0 && read.personalCannedResponses === 0 && read.automationRules.length === 0 && groupAliases.value.length === 0 && articles.value === 0 && !read.excludedFromSatisfactionSurvey;
});
const ruleKey = (rule: TopicUsages['automationRules'][number]): string =>
  rule.byCondition && rule.byAction ? 'config.topics.deleteDialog.byBoth' : rule.byAction ? 'config.topics.deleteDialog.byAction' : 'config.topics.deleteDialog.byCondition';
const ticketsLine = computed(() => {
  const tickets = usages.value?.tickets;
  if (tickets === undefined) return '';
  return tickets.capped ? t('config.topics.deleteDialog.ticketsCapped', { count: tickets.count }) : t('config.topics.deleteDialog.tickets', { count: tickets.count }, tickets.count);
});
const message = (code: string): string => t(problemMessageKey(code, (key) => te(key)));

async function confirm(): Promise<void> {
  const topic = props.topic;
  if (topic === undefined || usages.value === undefined || blocked.value) return;
  if (await action.run({ kind: 'topic.delete', topicId: topic.id })) emit('close');
}
</script>

<template>
  <UiDialog
    :open="topic !== undefined"
    :title="t('config.topics.deleteTitle', { topic: topic?.name ?? '' })"
    @close="emit('close')"
  >
    <div
      v-if="topic !== undefined"
      class="usages"
      data-part="topic-delete"
    >
      <p
        v-if="usages === undefined && loadError === undefined"
        class="cfg-muted"
        data-part="usages-loading"
      >
        {{ t('config.topics.deleteDialog.loading') }}
      </p>
      <UiNotice
        v-else-if="loadError !== undefined"
        tone="error"
        data-part="usages-error"
      >
        {{ message(loadError) }}
      </UiNotice>
      <template v-else-if="usages !== undefined">
        <UiNotice
          v-if="usages.tickets.count > 0"
          tone="warning"
          data-part="usage-tickets"
        >
          {{ ticketsLine }} {{ t('config.topics.deleteDialog.ticketsBlock') }}
        </UiNotice>
        <UiNotice
          v-if="usages.children.length > 0"
          tone="warning"
          data-part="usage-children"
        >
          {{ t('config.topics.deleteDialog.children', { names: usages.children.map((child) => child.name).join(', ') }) }}
        </UiNotice>
        <template v-if="!blocked">
          <p>{{ t('config.topics.deleteDialog.text') }}</p>
          <p
            v-if="unused"
            data-part="usage-none"
          >
            {{ t('config.topics.deleteDialog.unused') }}
          </p>
          <div v-if="usages.cannedResponses.length > 0 || usages.personalCannedResponses > 0">
            <p class="usages__head">
              {{ t('config.topics.deleteDialog.cannedResponses') }}
            </p>
            <ul
              v-if="usages.cannedResponses.length > 0"
              class="usages__list"
              data-part="usage-canned"
            >
              <li
                v-for="reply in usages.cannedResponses"
                :key="reply.id"
              >
                {{ reply.title }}
              </li>
            </ul>
            <p
              v-if="usages.personalCannedResponses > 0"
              class="cfg-muted"
              data-part="usage-personal"
            >
              {{ t('config.topics.deleteDialog.personal', { count: usages.personalCannedResponses }, usages.personalCannedResponses) }}
            </p>
          </div>
          <div v-if="usages.automationRules.length > 0">
            <p class="usages__head">
              {{ t('config.topics.deleteDialog.rules') }}
            </p>
            <ul class="usages__list">
              <li
                v-for="rule in usages.automationRules"
                :key="rule.id"
                data-part="usage-rule"
              >
                {{ t(ruleKey(rule), { name: rule.name }) }}
              </li>
            </ul>
          </div>
          <div v-if="groupAliases.length > 0">
            <p class="usages__head">
              {{ t('config.topics.deleteDialog.groupAliases') }}
            </p>
            <ul class="usages__list">
              <li
                v-for="alias in groupAliases"
                :key="alias.aliasId"
                data-part="usage-group-alias"
              >
                {{ t('config.topics.deleteDialog.groupAlias', { label: alias.label, group: alias.groupName }) }}
              </li>
            </ul>
          </div>
          <p
            v-if="articles > 0"
            data-part="usage-articles"
          >
            {{ t('config.topics.deleteDialog.articles', { count: articles }, articles) }}
          </p>
          <p
            v-if="usages.excludedFromSatisfactionSurvey"
            data-part="usage-survey"
          >
            {{ t('config.topics.deleteDialog.survey') }}
          </p>
          <UiNotice
            v-if="usages.automationRules.length > 0"
            tone="warning"
            data-part="rules-paused"
          >
            {{ t('config.topics.deleteDialog.rulesPaused') }}
          </UiNotice>
        </template>
      </template>
      <UiNotice
        v-if="action.error.value"
        tone="error"
        data-part="error"
      >
        {{ message(action.error.value) }}
      </UiNotice>
    </div>
    <template #footer>
      <template v-if="usages !== undefined && !blocked">
        <UiButton
          variant="quiet"
          data-part="cancel"
          @click="emit('close')"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="submit"
          :busy="action.busy.value"
          @click="confirm"
        >
          {{ t('config.topics.deleteDialog.submit') }}
        </UiButton>
      </template>
      <template v-else>
        <UiButton
          variant="quiet"
          data-part="done"
          @click="emit('close')"
        >
          {{ t('common.close') }}
        </UiButton>
        <UiButton
          v-if="blocked && topic !== undefined && !topic.archived"
          data-part="archive"
          @click="topic && emit('archive', topic)"
        >
          {{ t('config.topics.deleteDialog.archive') }}
        </UiButton>
      </template>
    </template>
  </UiDialog>
</template>

<style scoped>
.usages {
  display: grid;
  gap: var(--space-3);
}

.usages p {
  margin: 0;
}

.usages__head {
  font-weight: 600;
}

.usages__list {
  margin: var(--space-1) 0 0;
  padding-inline-start: var(--space-5);
}
</style>
