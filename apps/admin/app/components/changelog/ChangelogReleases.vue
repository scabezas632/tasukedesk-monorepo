<script setup lang="ts">
import { textIn } from '../../utils/changelog';
import type { ChangelogRelease } from '../../utils/changelog';
import { formatDate } from '../../utils/format';

/**
 * The releases of «Cambios recientes», in the order given (newest first): each one under its version and the day it was released, with its changes as a short title and a
 * sentence in the language of the panel. The installed version (`installed`, the one at the foot of the rail) carries «Versión instalada»; a build of a commit matches no release
 * and marks none. The day is a calendar day, not an instant: it is read in UTC so it never moves with the agent's zone.
 */
defineProps<{ releases: readonly ChangelogRelease[]; locale: string; installed?: string | undefined }>();
const { t } = useI18n();
</script>

<template>
  <ol
    class="changelog"
    :aria-label="t('changelog.releases')"
  >
    <li
      v-for="release in releases"
      :key="release.version"
      class="changelog__release"
      data-part="release"
      :data-version="release.version"
    >
      <header class="changelog__head">
        <h2 class="changelog__version">
          {{ t('changelog.version', { version: release.version }) }}
        </h2>
        <span
          v-if="release.version === installed"
          class="changelog__installed"
          data-part="installed"
        >{{ t('changelog.installed') }}</span>
        <time
          class="changelog__date"
          :datetime="release.date"
        >{{ formatDate(release.date, locale, 'UTC') }}</time>
      </header>
      <ul class="changelog__changes">
        <li
          v-for="change in release.changes"
          :key="change.title.es"
          class="changelog__change"
          data-part="change"
        >
          <p
            class="changelog__title"
            data-part="change-title"
          >
            {{ textIn(change.title, locale) }}
          </p>
          <p
            class="changelog__text"
            data-part="change-text"
          >
            {{ textIn(change.text, locale) }}
          </p>
        </li>
      </ul>
    </li>
  </ol>
</template>

<style scoped>
.changelog {
  display: grid;
  gap: var(--space-6);
  max-inline-size: 48rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.changelog__release {
  display: grid;
  gap: var(--space-3);
}

/* The version, its mark and the day on one line that wraps on a phone; a hairline under it separates the releases. */
.changelog__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2) var(--space-3);
  padding-block-end: var(--space-2);
  border-block-end: 1px solid var(--color-line);
}

.changelog__version {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-lg);
  line-height: var(--leading-tight);
}

.changelog__installed {
  padding: 0 var(--space-2);
  border: 1px solid var(--color-state-on-line);
  border-radius: var(--radius-sm);
  background: var(--color-state-on-bg);
  color: var(--color-state-on-ink);
  font-size: var(--text-xs);
  font-weight: 600;
}

.changelog__date {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.changelog__changes {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.changelog__change {
  display: grid;
  gap: var(--space-1);
}

.changelog__title {
  margin: 0;
  font-weight: 600;
}

.changelog__text {
  margin: 0;
  color: var(--color-ink-muted);
  line-height: var(--leading-body);
}
</style>
