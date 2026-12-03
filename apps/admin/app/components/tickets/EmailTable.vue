<script setup lang="ts">
import LinkedText from './LinkedText.vue';

/**
 * A data table of a customer's e-mail (ADR-0137 §6) as the adapter wrote it, in columns of spaces: a block of its own in fixed-width letters, with lines that are not
 * cut and a scroll of its own when it is wider than the message, and an accessible name of its own. A bare web address in it opens through `/redirect` like the rest
 * of the body (ADR-0108 §2, `LinkedText`). Nothing here is HTML: the text is drawn as text. Used by the ticket's conversation and by the triage panel.
 */
defineProps<{ text: string }>();
const { t } = useI18n();
</script>

<template>
  <div
    class="email-table"
    data-part="email-table"
    role="group"
    tabindex="0"
    :aria-label="t('tickets.email.table')"
  ><pre><LinkedText :text="text" /></pre></div>
</template>

<style scoped>
.email-table {
  max-inline-size: 100%;
  margin-block: var(--space-2);
  overflow-x: auto;
}

.email-table pre {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  white-space: pre;
}
</style>
