<script setup lang="ts">
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import CourseStep from './CourseStep.vue';

/**
 * ADR-0170 §7, ADR-0177 §3: whether finishing the course, or the path (`of`), gives a certificate, as its last step: a switch, saved with the rest like everything on the page. It carries the name of the academy, which only the
 * administrator of the product sets: while it has none (`academyName`), nobody gets it.
 */
const given = defineModel<boolean>({ required: true });
withDefaults(defineProps<{ academyName: string | null; disabled?: boolean; of?: 'course' | 'path' }>(), { of: 'course' });
const { t } = useI18n();
</script>

<template>
  <CourseStep last>
    <template #mark>
      <UiIcon
        name="award"
        :size="18"
      />
    </template>
    <div
      class="course-step__card"
      data-part="certificate"
    >
      <div class="certificate__what">
        <h2>{{ t(`dojo.${of}.certificateStep`) }}</h2>
        <p>{{ t(`dojo.${of}.certificateHint`) }}</p>
      </div>
      <UiSwitch
        v-model="given"
        class="certificate__switch"
        :label="t(`dojo.certificate.label.${of}`)"
        :state="t(`common.stateTag.${given ? 'on' : 'off'}`)"
        :disabled="disabled"
      />
    </div>
    <UiNotice
      v-if="given && academyName === null"
      class="certificate__notice"
      tone="warning"
      compact
      data-part="certificate-no-name"
    >
      {{ t('dojo.certificate.noName') }}
    </UiNotice>
  </CourseStep>
</template>

<style scoped>
.certificate__what {
  flex: 1 1 10rem;
  min-width: 0;
}

.certificate__what h2,
.certificate__what p {
  margin: 0;
}

.certificate__what h2 {
  font-family: var(--font-ui);
  font-size: var(--text-base);
}

.certificate__what p {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.certificate__switch {
  margin-inline: auto var(--space-2);
}

/* The title beside it says what it turns on: the word of the state is for the accessibility tree only, the track shows it. */
.certificate__switch :deep(.switch__label) {
  display: none;
}

.certificate__notice {
  margin-block-start: var(--space-2);
}
</style>
