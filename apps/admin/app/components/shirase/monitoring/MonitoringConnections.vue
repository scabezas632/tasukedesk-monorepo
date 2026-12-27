<script setup lang="ts">
import { computed, ref } from 'vue';
import type { MonitoringConnectionSummary } from '@tasuke/sdk';
import { connectionPath, connectPath, dayWords, lastSeenWords, momentOfDay, MONITORING_TOOLS } from '../../../utils/monitoring';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import ToolMark from './ToolMark.vue';

/** ADR-0173 §6: the connections of the organization, the revoked ones behind their own row; without any in use, the tools to start with. */
const props = defineProps<{ items: readonly MonitoringConnectionSummary[]; administers: boolean; now: number }>();
const { t, locale } = useI18n();
const inUse = computed(() => props.items.filter(({ revokedAt }) => revokedAt === null));
const revoked = computed(() => props.items.filter(({ revokedAt }) => revokedAt !== null));
const showRevoked = ref(false);
const shown = computed(() => (showRevoked.value ? [...inUse.value, ...revoked.value] : inUse.value));

function line({ tool, revokedAt, lastSignalAt, createdAt, createdBy }: MonitoringConnectionSummary): string {
  const name = t(`shirase.monitoring.tools.${tool}`);
  if (revokedAt !== null) return t('shirase.monitoring.list.revokedSince', { tool: name, when: momentOfDay(revokedAt, props.now, locale.value, t) });
  if (lastSignalAt !== null) return t('shirase.monitoring.list.lastSignal', { tool: name, when: lastSeenWords(lastSignalAt, props.now, locale.value, t) });
  return t('shirase.monitoring.list.created', { tool: name, day: dayWords(createdAt, props.now, locale.value, t), name: createdBy.displayName ?? t('shirase.bulletins.someone') });
}
</script>

<template>
  <div class="connections">
    <ConfigPageAction v-if="administers && inUse.length > 0">
      <NuxtLink
        class="connections__connect"
        data-part="connect"
        :to="connectPath()"
      >
        <UiIcon name="plus" />
        {{ t('shirase.monitoring.connect') }}
      </NuxtLink>
    </ConfigPageAction>

    <section
      v-if="inUse.length === 0"
      class="cfg-card connections__first"
    >
      <h2>{{ t(administers ? 'shirase.monitoring.empty.title' : 'shirase.monitoring.empty.readOnlyTitle') }}</h2>
      <p class="cfg-muted">
        {{ t(administers ? 'shirase.monitoring.empty.text' : 'shirase.monitoring.empty.readOnly') }}
      </p>
      <ul
        v-if="administers"
        class="connections__tools"
      >
        <li
          v-for="tool in MONITORING_TOOLS"
          :key="tool"
          data-part="tool"
        >
          <NuxtLink
            class="connections__tool"
            :to="connectPath(tool)"
          >
            <ToolMark :tool="tool" />
            <span class="connections__words"><span class="cfg-strong">{{ t(`shirase.monitoring.tools.${tool}`) }}</span><span class="cfg-muted">{{ t(`shirase.monitoring.empty.tools.${tool}`) }}</span></span>
          </NuxtLink>
        </li>
      </ul>
      <p class="connections__note">
        <UiIcon
          name="info"
          :size="16"
        />
        {{ t('shirase.monitoring.empty.note') }}
      </p>
    </section>

    <ul
      v-if="shown.length > 0 || revoked.length > 0"
      class="cfg-card connections__list"
      :aria-label="t('shirase.monitoring.list.label')"
    >
      <li
        v-for="connection in shown"
        :key="connection.id"
        data-part="connection"
      >
        <NuxtLink
          class="connections__row"
          :to="connectionPath(connection.id)"
        >
          <ToolMark :tool="connection.tool" />
          <span class="connections__words"><span class="cfg-strong">{{ connection.name }}</span><span class="cfg-muted">{{ line(connection) }}</span></span>
          <span
            v-if="connection.revokedAt === null && connection.ignored > 0"
            class="connections__tag connections__tag--warning"
            data-part="ignored"
          ><UiIcon
            name="triangle-alert"
            :size="16"
          />{{ t('shirase.monitoring.list.ignoredToday', { count: connection.ignored }, connection.ignored) }}</span>
          <span
            v-else-if="connection.revokedAt === null && connection.lastSignalAt === null"
            class="connections__tag"
            data-part="waiting"
          ><UiIcon
            name="clock"
            :size="16"
          />{{ t('shirase.monitoring.list.waiting') }}</span>
          <UiIcon
            class="connections__go"
            name="chevron-right"
          />
        </NuxtLink>
      </li>
      <li
        v-if="revoked.length > 0"
        class="connections__revoked"
        data-part="revoked"
      >
        <span class="cfg-muted">{{ t('shirase.monitoring.list.revokedCount', { count: revoked.length }, revoked.length) }}</span>
        <UiButton
          variant="quiet"
          :aria-expanded="showRevoked"
          @click="showRevoked = !showRevoked"
        >
          {{ t(showRevoked ? 'shirase.monitoring.list.hide' : 'shirase.monitoring.list.see') }}
        </UiButton>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.connections {
  display: grid;
  gap: var(--space-4);
}

.connections__connect {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  color: var(--color-action-ink);
  text-decoration: none;
  background: var(--color-action);
  border-radius: var(--radius-md);
}

.connections__connect:hover {
  background: var(--color-action-hover);
}

.connections__first {
  display: grid;
  gap: var(--space-3);
}

.connections__tools {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(20rem, 100%), 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.connections__tools li {
  display: grid;
}

.connections__tool {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  color: var(--color-ink);
  text-decoration: none;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.connections__tool:hover,
.connections__row:hover {
  background: var(--color-surface-sunken);
}

.connections__words {
  display: grid;
  flex: 1 1 12rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.connections__note {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.connections__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.connections__list > li + li {
  border-top: 1px solid var(--color-line);
}

.connections__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-3) var(--space-4);
  color: var(--color-ink);
  text-decoration: none;
}

.connections__tag {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  min-height: 1.75rem;
  font-size: var(--text-xs);
  font-weight: 700;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.connections__tag--warning {
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.connections__go {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
}

.connections__revoked {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
}
</style>
