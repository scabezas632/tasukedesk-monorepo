<script setup lang="ts">
/** A headline figure of a report. `value` is what is read, already in words where it needs them; `null` for one nobody can compute. */
export interface ReportTile {
  readonly part: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly value: string | number | null;
}

/** The headline figures of a report, one card each, presentational. A figure nobody can compute is «no data», never a 0. */
defineProps<{ tiles: readonly ReportTile[] }>();
const { t } = useI18n();
</script>

<template>
  <dl class="tiles">
    <div
      v-for="tile in tiles"
      :key="tile.part"
      class="cfg-card"
      :data-part="tile.part"
    >
      <dt class="tiles__label">
        {{ tile.label }}
      </dt>
      <dd class="tiles__value">
        <template v-if="tile.value === null">
          <span aria-hidden="true">{{ t('config.satisfactionReport.noValue') }}</span>
          <span class="tiles__hint">{{ t('config.satisfactionReport.noData') }}</span>
        </template>
        <template v-else>
          {{ tile.value }}
        </template>
      </dd>
      <dd
        v-if="tile.hint"
        class="tiles__hint"
      >
        {{ tile.hint }}
      </dd>
    </div>
  </dl>
</template>

<style scoped>
.tiles {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
  margin: 0;
}
.tiles dd {
  margin: 0;
}
.tiles__label {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.tiles__value {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  font-size: var(--text-xl);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tiles__hint {
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink-muted);
}
</style>
