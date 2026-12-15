<script setup lang="ts">
import { useId } from 'vue';
import { newRuleFrom, withRule } from '../../utils/automation-address';
import { RULE_TEMPLATES, TRIGGER_GROUPS } from '../../utils/automation-rule-start';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

/** How a new rule starts: from a template, or from its trigger alone. Each one is an address, so going back chooses again. */
const emit = defineEmits<{ cancel: [] }>();
const { t } = useI18n();
const uid = useId();
const addressOf = (start: string) => ({ query: withRule<string>({}, newRuleFrom(start)) });
</script>

<template>
  <div
    class="start"
    data-part="rule-start"
  >
    <UiButton
      variant="quiet"
      class="start__back"
      data-part="automation-cancel"
      @click="emit('cancel')"
    >
      <UiIcon name="arrow-left" />
      {{ t('config.automations.backToAll') }}
    </UiButton>

    <section class="start__section">
      <h2 class="start__title">{{ t('config.automations.start.templates') }}</h2>
      <p class="start__hint">{{ t('config.automations.start.templatesHint') }}</p>
      <ul class="start__templates">
        <li
          v-for="template in RULE_TEMPLATES"
          :key="template"
        >
          <NuxtLink
            class="cfg-card start__template"
            data-part="rule-template"
            :to="addressOf(template)"
          >
            <strong>{{ t(`config.automations.start.template.${template}.title`) }}</strong>
            <span class="start__does">{{ t(`config.automations.start.template.${template}.text`) }}</span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section class="start__section">
      <h2 class="start__title">{{ t('config.automations.start.blank') }}</h2>
      <p class="start__hint">{{ t('config.automations.start.blankHint') }}</p>
      <div class="cfg-card start__groups">
        <div
          v-for="group in TRIGGER_GROUPS"
          :key="group.id"
        >
          <h3 class="start__group">{{ t(`config.automations.eventGroup.${group.id}`) }}</h3>
          <ul class="start__triggers">
            <li
              v-for="start in group.starts"
              :key="start"
            >
              <NuxtLink
                class="start__trigger"
                data-part="rule-trigger"
                :aria-labelledby="`${uid}-${start}-name`"
                :aria-describedby="`${uid}-${start}`"
                :to="addressOf(start)"
              >
                <span class="start__trigger-text">
                  <span
                    :id="`${uid}-${start}-name`"
                    class="start__trigger-name"
                  >{{ start === 'TIME' ? t('config.automations.start.time') : t(`config.automations.eventName.${start}`) }}</span>
                  <span
                    :id="`${uid}-${start}`"
                    class="start__trigger-hint"
                  >{{ start === 'TIME' ? t('config.automations.start.timeDescription') : t(`config.automations.eventDescription.${start}`) }}</span>
                </span>
                <UiIcon
                  name="chevron-right"
                  :size="16"
                />
              </NuxtLink>
            </li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.start {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-5);
}
.start__back {
  align-self: flex-start;
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the page */
}
.start ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.start__title {
  margin: 0;
  font-size: var(--text-lg);
}
.start__hint {
  margin: 0 0 var(--space-3);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.start .start__templates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(18.75rem, 100%), 1fr));
  gap: var(--space-4);
}
.start__template {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  block-size: 100%;
  text-decoration: none;
}
.start__template:hover strong,
.start__trigger:hover {
  text-decoration: underline;
}
.start__does {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  text-wrap: pretty;
}
.start__groups {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(13.75rem, 100%), 1fr));
  gap: var(--space-5) var(--space-6);
}
.start__group {
  margin: 0 0 var(--space-1);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.start__trigger {
  display: flex;
  align-items: center;
  padding-block: var(--space-2);
  justify-content: space-between;
  gap: var(--space-2);
  min-block-size: var(--tap);
  border-top: 1px solid var(--color-line);
  text-decoration: none;
}
.start__trigger-text {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.start__trigger-name {
  font-weight: 600;
}
.start__trigger-hint {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-weight: 400;
  text-wrap: pretty;
}
</style>
