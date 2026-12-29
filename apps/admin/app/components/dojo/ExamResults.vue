<script setup lang="ts">
import type { Exam } from '@tasuke/sdk';
import CompleterList from './CompleterList.vue';

/** ADR-0170 §6, §9: how people do with an exam, who passed it, never what anybody answered, and who changed it last. */
defineProps<{ exam: Exam; contacts?: boolean; edited?: string | undefined }>();
const { t, n } = useI18n();
</script>

<template>
  <div class="results">
    <section
      v-if="exam.enabled || exam.answered > 0"
      class="cfg-card results__card"
      data-part="exam-results"
    >
      <h2>{{ t('dojo.exam.results.title') }}</h2>
      <p v-if="exam.answered === 0">
        {{ t('dojo.exam.results.none') }}
      </p>
      <p v-else>
        {{ t('dojo.exam.results.answered', { count: n(exam.answered) }, exam.answered) }}
        {{ t('dojo.exam.results.passed', { count: n(exam.passed) }, exam.passed) }}
      </p>
      <p class="results__muted">
        {{ t('dojo.exam.results.answers') }}
      </p>
    </section>
    <CompleterList
      v-if="exam.version > 0"
      :id="exam.id"
      :kind="exam.kind === 'COURSE' ? 'course' : 'article'"
      exam
      :contacts="contacts"
    />
    <p
      v-if="edited"
      class="results__muted"
      data-part="exam-edited"
    >
      {{ edited }}
    </p>
  </div>
</template>

<style scoped>
.results,
.results__card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.results__card {
  gap: var(--space-2);
}

.results p,
.results h2 {
  margin: 0;
  overflow-wrap: anywhere;
}

.results h2 {
  font-size: var(--text-md);
}

.results__muted {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
