<script setup lang="ts">
import { computed } from 'vue';
import { alertmanagerReceiver, KEY_HEADER, toolBody } from '../../../utils/monitoring';
import type { MonitoringTool } from '../../../utils/monitoring';
import InstallationCopyField from '../../installation/InstallationCopyField.vue';
import CopyBlock from './CopyBlock.vue';

/**
 * What to paste in each tool (ADR-0173 §6; the same steps as `docs/06-integraciones.md`). `secret` is the key, known only right after it is made: without it, its place says where it
 * is and the receiver of Alertmanager carries a placeholder.
 */
const props = defineProps<{ tool: MonitoringTool; url: string; secret?: string }>();
const { t } = useI18n();
const body = computed(() => toolBody(props.tool, t('shirase.monitoring.steps.signalWords')));
const receiver = computed(() => alertmanagerReceiver(props.url, props.secret ?? t('shirase.monitoring.steps.keyPlaceholder')));
const said = (step: string): string => t(`shirase.monitoring.steps.${props.tool}.${step}`);
const noBody = computed(() => t('shirase.monitoring.steps.noBody', { tool: t(`shirase.monitoring.tools.${props.tool}`) }));
</script>

<template>
  <div
    v-if="tool === 'ALERTMANAGER'"
    class="steps"
  >
    <CopyBlock
      :label="t('shirase.monitoring.steps.receiver')"
      :value="receiver"
    />
    <p
      v-if="secret === undefined"
      class="cfg-muted"
    >
      {{ t('shirase.monitoring.steps.kept') }}
    </p>
    <p class="cfg-muted">
      {{ noBody }}
    </p>
    <p class="cfg-muted">
      {{ t('shirase.monitoring.steps.route') }}
    </p>
  </div>
  <div
    v-else
    class="steps"
  >
    <ol class="steps__list">
      <li>
        <p>{{ said('destination') }}</p>
        <span class="steps__label">{{ t('shirase.monitoring.steps.address') }}</span>
        <InstallationCopyField
          :label="t('shirase.monitoring.steps.address')"
          :value="url"
        />
      </li>
      <li>
        <p>{{ said('header') }}</p>
        <div class="steps__pair">
          <div>
            <span class="steps__label">{{ t('shirase.monitoring.steps.header') }}</span>
            <InstallationCopyField
              :label="t('shirase.monitoring.steps.header')"
              :value="KEY_HEADER"
            />
          </div>
          <div>
            <span class="steps__label">{{ t('shirase.monitoring.steps.value') }}</span>
            <InstallationCopyField
              v-if="secret !== undefined"
              :label="t('shirase.monitoring.steps.value')"
              :value="secret"
            />
            <p
              v-else
              class="cfg-muted"
            >
              {{ t('shirase.monitoring.steps.kept') }}
            </p>
          </div>
        </div>
      </li>
      <li v-if="body !== undefined">
        <p>{{ said('body') }}</p>
        <CopyBlock
          :label="t('shirase.monitoring.steps.body')"
          :value="body"
        />
        <p
          v-if="tool === 'NEW_RELIC'"
          class="cfg-muted"
          data-part="services-note"
        >
          {{ said('services') }}
        </p>
      </li>
      <li v-if="tool === 'NEW_RELIC'">
        <p>{{ said('enable') }}</p>
      </li>
    </ol>
    <p
      v-if="tool === 'GRAFANA'"
      class="cfg-muted"
    >
      {{ noBody }}
    </p>
  </div>
</template>

<style scoped>
.steps {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.steps__list {
  display: grid;
  gap: var(--space-4);
  margin: 0;
  padding-inline-start: var(--space-5);
}

.steps__list > li {
  min-width: 0;
}

.steps__list > li > * + * {
  margin-top: var(--space-2);
}

.steps__label {
  display: block;
  margin-bottom: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.steps__pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr));
  gap: var(--space-3);
}

/* Two fields in a row leave each one less room: its button stays beside it. */
.steps__pair :deep(.copy__value) {
  flex-basis: 8rem;
}
</style>
