<script setup lang="ts">
import { useDojoExam } from '../../composables/useDojoExam';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/** ADR-0170 §6: the exam of an article, beside it: whether the customers are asked for it, what it takes to pass, and the way to its page. */
const props = defineProps<{ id: string }>();
const { t, te, n } = useI18n();
const { exam, failure, load, count } = useDojoExam(() => 'article', () => props.id, () => undefined);
</script>

<template>
  <section
    class="cfg-card exam-card"
    data-part="exam-card"
  >
    <h2>{{ t('dojo.exam.title') }}</h2>
    <UiNotice
      v-if="failure !== undefined"
      tone="error"
      compact
    >
      {{ t(problemMessageKey(problemCode(failure), (key) => te(key))) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="exam-retry"
          @click="load"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <p
      v-else-if="exam === undefined"
      class="cfg-muted"
      role="status"
    >
      {{ t('common.loading') }}
    </p>
    <template v-else>
      <p>
        <UiStateTag
          :state="exam.enabled ? 'on' : 'off'"
          data-part="exam-status"
        />
      </p>
      <p>{{ count === 0 ? t('dojo.exam.card.none') : t('dojo.exam.card.summary', { count: n(count), passMark: n(exam.passMark) }, count) }}</p>
      <p v-if="exam.enabled && exam.certificate">
        {{ t('dojo.exam.card.certificate') }}
      </p>
    </template>
    <NuxtLink
      class="exam-card__link"
      data-part="exam-open"
      :to="`/dojo/articles/${id}/exam`"
    >
      {{ exam !== undefined && count === 0 ? t('dojo.exam.card.create') : t('dojo.exam.card.open') }}
    </NuxtLink>
  </section>
</template>

<style scoped>
.exam-card {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.exam-card h2,
.exam-card p {
  margin: 0;
  overflow-wrap: anywhere;
}

.exam-card h2 {
  font-size: var(--text-md);
}

.exam-card__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
}
</style>
