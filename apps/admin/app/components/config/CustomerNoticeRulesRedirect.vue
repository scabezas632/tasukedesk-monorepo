<script setup lang="ts">
import ConfigCard from './ConfigCard.vue';

/** ADR-0085 §9: acknowledgement and escalation customer notices are pre-created automation rules; this card replaces the legacy panels on Replies. */
const { t } = useI18n();
const rules = ['acknowledgement', 'escalation'] as const;
</script>

<template>
  <ConfigCard
    :title="t('config.replies.customerNotices.title')"
    :purpose="t('config.replies.customerNotices.purpose')"
  >
    <p class="cnr__lead">
      {{ t('config.replies.customerNotices.lead') }}
    </p>
    <ul class="cnr__rules">
      <li
        v-for="key in rules"
        :key="key"
      >
        {{ t(`config.replies.customerNotices.rule.${key}`) }}
      </li>
    </ul>
    <div class="cnr__foot">
      <NuxtLink
        class="cnr__link"
        to="/product/automations"
      >
        {{ t('config.replies.customerNotices.openAutomations') }}
      </NuxtLink>
    </div>
  </ConfigCard>
</template>

<style scoped>
.cnr__lead {
  margin: 0 0 var(--space-3);
}
.cnr__rules {
  margin: 0 0 var(--space-4);
  padding-inline-start: var(--space-5);
}
.cnr__foot {
  display: flex;
  justify-content: flex-start;
}
.cnr__link {
  color: var(--color-link);
  font-weight: var(--font-weight-medium);
  text-decoration: underline;
}
</style>
