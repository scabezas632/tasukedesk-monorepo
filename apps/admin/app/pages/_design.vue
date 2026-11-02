<script setup lang="ts">
import UiButton from '../components/ui/UiButton.vue';
import DesignDomain from '../components/design/DesignDomain.vue';
import DesignTokens from '../components/design/DesignTokens.vue';
import DesignUi from '../components/design/DesignUi.vue';
import { SECTIONS } from '../components/design/sections';
import { PREVIEW_THEMES, useThemePreview } from '../components/design/theme-preview';
import type { Group } from '../components/design/sections';

/**
 * The component catalog: the token scales, every Ui component with its variants and states, and the domain pieces, on one page. Development only: nuxt.config.ts takes this page out of the routes
 * of every other mode, so `/_design` does not exist in production. It sits behind the panel's login like any page (the BFF refuses anonymous calls), and has no shell of its own.
 * Open it with `corepack pnpm --filter admin dev`, then `/_design`.
 */
definePageMeta({ layout: false });
const { t, locale, setLocale } = useI18n();
useHead({ title: () => t('design.title') });

const { theme } = useThemePreview();

const GROUPS: readonly Group[] = ['tokens', 'ui', 'domain'];
const inGroup = (group: Group) => SECTIONS.filter((section) => section.group === group);
</script>

<template>
  <div
    class="catalog"
    data-design-catalog
  >
    <aside class="catalog__nav">
      <p class="catalog__brand">{{ t('design.title') }}</p>
      <nav :aria-label="t('design.navLabel')">
        <template
          v-for="group in GROUPS"
          :key="group"
        >
          <p class="catalog__group">{{ t(`design.groups.${group}`) }}</p>
          <ul class="catalog__links">
            <li
              v-for="section in inGroup(group)"
              :key="section.id"
            >
              <a :href="`#${section.id}`">{{ t(`design.sections.${section.id}.title`) }}</a>
            </li>
          </ul>
        </template>
      </nav>
    </aside>
    <main class="catalog__main">
      <header class="catalog__head">
        <h1>{{ t('design.title') }}</h1>
        <p class="catalog__lead">{{ t('design.lead') }}</p>
        <p class="catalog__dev">{{ t('design.devOnly') }}</p>
        <div
          class="catalog__choice"
          role="group"
          :aria-label="t('design.language')"
        >
          <UiButton
            v-for="code in ['es', 'en'] as const"
            :key="code"
            :variant="locale === code ? 'action' : 'secondary'"
            :aria-pressed="locale === code ? 'true' : 'false'"
            @click="setLocale(code)"
          >{{ code.toUpperCase() }}</UiButton>
        </div>
        <div
          class="catalog__choice"
          role="group"
          :aria-label="t('design.theme.label')"
        >
          <UiButton
            v-for="option in PREVIEW_THEMES"
            :key="option"
            :variant="theme === option ? 'action' : 'secondary'"
            :aria-pressed="theme === option ? 'true' : 'false'"
            @click="theme = option"
          >{{ option === 'dark' ? t('design.theme.dark') : t('design.theme.light') }}</UiButton>
        </div>
      </header>
      <h2 class="catalog__h2">{{ t('design.groups.tokens') }}</h2>
      <DesignTokens :theme="theme" />
      <h2 class="catalog__h2">{{ t('design.groups.ui') }}</h2>
      <DesignUi />
      <h2 class="catalog__h2">{{ t('design.groups.domain') }}</h2>
      <DesignDomain />
    </main>
  </div>
</template>

<style scoped>
.catalog {
  display: grid;
  grid-template-columns: var(--rail-width) minmax(0, 1fr);
  min-height: 100vh;
  background: var(--color-ground);
}

.catalog__nav {
  position: sticky;
  top: 0;
  align-self: start;
  max-height: 100vh;
  overflow-y: auto;
  padding: var(--space-4);
  color: var(--color-rail-ink);
  background: var(--color-rail);
}

.catalog__brand {
  font-weight: 700;
  font-size: var(--text-md);
}

.catalog__group {
  margin-top: var(--space-4);
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--color-rail-muted);
}

.catalog__links {
  margin: var(--space-1) 0 0;
  padding: 0;
  list-style: none;
}

.catalog__links a {
  display: block;
  padding: var(--space-1) var(--space-2);
  margin-inline: calc(var(--space-2) * -1);
  color: var(--color-rail-ink);
  border-radius: var(--radius-sm);
  text-decoration: none;
}

.catalog__links a:hover {
  background: var(--color-rail-hover);
}

.catalog__main {
  min-width: 0;
  padding: var(--space-5) var(--space-6) var(--space-7);
}

.catalog__head {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  padding-bottom: var(--space-4);
}

.catalog__lead {
  max-inline-size: 70ch;
}

.catalog__dev {
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.catalog__choice {
  display: flex;
  gap: var(--space-2);
}

.catalog__h2 {
  margin-top: var(--space-6);
  font-size: var(--text-xl);
}

@media (max-width: 48rem) {
  .catalog {
    grid-template-columns: minmax(0, 1fr);
  }

  .catalog__nav {
    position: static;
    max-height: none;
  }

  .catalog__links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
  }

  .catalog__links a {
    margin-inline: 0;
    padding-block: var(--space-2);
  }

  .catalog__main {
    padding: var(--space-4);
  }
}
</style>
