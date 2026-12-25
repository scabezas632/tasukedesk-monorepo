<script setup lang="ts">
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import PathStep from './PathStep.vue';

/**
 * ADR-0170 §7: whether finishing the path gives a certificate, as its last step: a switch, saved with the rest like everything on the page. It carries the name of the academy, which only the
 * administrator of the product sets: while it has none (`academyName`), nobody gets it.
 */
const given = defineModel<boolean>({ required: true });
defineProps<{ academyName: string | null; disabled?: boolean }>();
const { t } = useI18n();
</script>

<template>
  <PathStep last>
    <template #mark>
      <UiIcon
        name="award"
        :size="18"
      />
    </template>
    <div
      class="path-step__card"
      data-part="certificate"
    >
      <div class="certificate__what">
        <h2>{{ t('dojo.path.certificateStep') }}</h2>
        <p>{{ t('dojo.path.certificateHint') }}</p>
      </div>
      <UiSwitch
        v-model="given"
        class="certificate__switch"
        :label="t('dojo.certificate.label.path')"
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
  </PathStep>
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
