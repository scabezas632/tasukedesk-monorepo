<script setup lang="ts">
import { computed } from 'vue';
import BrandLockup from '../shell/BrandLockup.vue';
import ThemeSelect from '../shell/ThemeSelect.vue';
import UiTasu from '../ui/UiTasu.vue';
import type { TasuPose } from '../ui/UiTasu.vue';
import { useThemePreference } from '../../composables/useThemePreference';
import { coverDate } from './cover-date';
import type { CoverDate } from './cover-date';

/**
 * «Agenda abierta»: the frame of every screen before sign-in (login, invitation, setup, organization; DESIGN.md «Components»). The screen is an open planner: the indigo cover (the rail's
 * colour) with the mark, today's date in the planner face and Tasu in the pose the page names, then the paper page with the page's title, its notice and its content, aligned to the start
 * in a reading column. No seal, no washi tape and no texture: the planner is told by the cover, the spine and the date. The theme selector sits at the foot of the cover (ADR-0101).
 *
 * The frame is the `auth-frame` container and lays itself out by its own width: from 48rem the cover is a column of 15 to 26rem beside the page; below, the cover is a strip on top (mark,
 * short date, small Tasu) and the theme selector moves to the foot of the page. The page's column keeps 26rem whenever the frame is 48rem or wider, so the cover never squeezes the form.
 *
 * `embedded`: inside another page (the catalog): no `main` landmark, no `h1`, no viewport height and no theme selector, which would change the agent's theme. `now` fixes the date for the catalog and
 * the tests; otherwise it is the clock when the page opened.
 */
const props = withDefaults(defineProps<{ title: string; pose: TasuPose; tasuAlt?: string; embedded?: boolean; now?: number }>(), { tasuAlt: undefined, embedded: false, now: undefined });
const { locale, t } = useI18n();
/** Tasu speaks only where it greets: waving, it says so in words; in any other pose it is `alt=""`, because the title and the notice say the moment. A page may still give it words (`tasuAlt`). */
const alt = computed(() => props.tasuAlt ?? (props.pose === 'hello' ? t('auth.login.hello') : ''));
const { preference, choose } = useThemePreference();
// Computed in setup, which is safe only because the panel has no SSR (`ssr: false`, nuxt.config.ts): if SSR is ever enabled, move the date to onMounted so the server's day cannot mismatch the browser's.
const today = props.now ?? Date.now(); // read once: the date of this visit, not a clock
/** The date is decoration: if the engine cannot build it (`coverDate` throws on a missing part), the cover goes without it rather than take the page down. */
const date = computed((): CoverDate | undefined => {
  try {
    return coverDate(today, locale.value);
  } catch {
    return undefined;
  }
});
</script>

<template>
  <div
    class="auth-frame"
    :class="{ 'auth-frame--embedded': embedded }"
  >
    <div class="auth-frame__book">
      <div
        class="auth-frame__cover"
        data-part="cover"
      >
        <BrandLockup
          class="auth-frame__brand"
          on-dark
        />
        <time
          v-if="date"
          class="auth-frame__date"
          :datetime="date.iso"
        >
          <span
            class="auth-frame__date-long"
            data-part="date-long"
          ><span class="auth-frame__day">{{ date.day }}</span> <span class="auth-frame__rest">{{ date.month }} · {{ date.weekday }}</span></span>
          <span
            class="auth-frame__date-short"
            data-part="date-short"
          ><span class="auth-frame__short-day">{{ date.day }} {{ date.shortMonth }}</span> <span class="auth-frame__rest">{{ date.weekday }}</span></span>
        </time>
        <UiTasu
          class="auth-frame__tasu"
          :pose="pose"
          :alt="alt"
        />
      </div>
      <component
        :is="embedded ? 'div' : 'main'"
        class="auth-frame__page"
      >
        <div class="auth-frame__content">
          <div class="auth-frame__head">
            <p
              v-if="$slots.kicker"
              class="auth-frame__kicker"
              data-part="kicker"
            >
              <slot name="kicker" />
            </p>
            <component
              :is="embedded ? 'p' : 'h1'"
              class="auth-frame__title"
            >
              {{ title }}
            </component>
          </div>
          <slot name="notice" />
          <slot />
        </div>
      </component>
      <div
        v-if="!embedded"
        class="auth-frame__theme"
      >
        <ThemeSelect
          class="auth-frame__theme-select"
          on-cover
          :model-value="preference"
          @update:model-value="choose"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The phone first: the cover is a strip on top, the page below it, the theme at the page's foot. */
.auth-frame {
  container: auth-frame / inline-size;
  color: var(--color-ink);
  background: var(--color-surface);
}

.auth-frame__book {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr auto;
  grid-template-areas:
    'cover'
    'page'
    'theme';
  min-height: 100vh;
  min-height: 100dvh;
}

.auth-frame--embedded {
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
}

.auth-frame--embedded .auth-frame__book {
  min-height: 32rem;
}

.auth-frame__cover {
  grid-area: cover;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-2) var(--space-4);
  color: var(--color-rail-ink);
  background: var(--color-rail);
}

.auth-frame__brand {
  flex: none;
  margin-inline-end: auto; /* the date and Tasu go to the strip's end, and Tasu stays there when there is no date */
}

.auth-frame__brand :deep(.brand-lockup__word) {
  display: none;
}

.auth-frame__date {
  display: block;
  font-family: var(--font-planner); /* the date line: Klee One's one use besides the seal kanji */
  font-weight: 600;
  text-align: end;
}

.auth-frame__date-long {
  display: none;
}

.auth-frame__date-short {
  display: grid;
  line-height: var(--leading-tight);
}

.auth-frame__short-day {
  font-size: var(--text-lg);
}

.auth-frame__rest {
  font-size: var(--text-sm);
  color: var(--color-rail-muted);
}

.auth-frame__cover .auth-frame__tasu {
  height: 3.5rem;
}

.auth-frame__page {
  grid-area: page;
  position: relative;
  display: grid;
  align-content: start;
  min-width: 0;
  padding: var(--space-6) var(--space-4) var(--space-5);
  background: var(--color-surface);
}

/* The spine: the paper darkens where it meets the cover. A drawn shade from a token, not one of the three shadows. */
.auth-frame__page::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 0.625rem;
  pointer-events: none;
  background: linear-gradient(to bottom, var(--color-spine), transparent);
}

.auth-frame__content {
  display: grid;
  gap: var(--space-4);
  width: 100%;
  max-width: 26rem;
  min-width: 0;
}

.auth-frame__head {
  display: grid;
  gap: var(--space-1);
}

/* The page's Headline. Embedded it is a paragraph that looks the same, so the page that holds the frame keeps its one h1. */
.auth-frame__title {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: var(--leading-tight);
  text-wrap: balance;
}

.auth-frame__kicker {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 500;
  color: var(--color-ink-muted);
}

.auth-frame__theme {
  grid-area: theme;
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border-top: 1px solid var(--color-line);
}

/* From 48rem of frame the cover is a column beside the page: 15rem at 768 px, a third of the frame up to 26rem. At 768 px the page keeps 522 px, so its 26rem column fits whole. */
@container auth-frame (min-width: 48rem) {
  .auth-frame__book {
    grid-template-columns: clamp(15rem, 32cqi, 26rem) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    grid-template-areas:
      'cover page'
      'theme page';
  }

  .auth-frame__cover {
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
    align-items: start;
    gap: var(--space-6);
    padding: var(--space-5) var(--space-5) var(--space-4);
  }

  .auth-frame__brand :deep(.brand-lockup__word) {
    display: inline;
  }

  .auth-frame__date {
    text-align: start;
  }

  .auth-frame__date-long {
    display: grid;
    gap: var(--space-1);
    line-height: var(--leading-tight);
  }

  .auth-frame__date-short {
    display: none;
  }

  .auth-frame__day {
    font-size: 2.25rem; /* the day of the cover, written large as on a planner's page; the date line stays 1.0625rem elsewhere */
  }

  .auth-frame__rest {
    font-size: var(--text-md);
  }

  .auth-frame__cover .auth-frame__tasu {
    grid-row: 3; /* at the foot of the cover, with or without the date above */
    align-self: end;
    height: 9rem;
  }

  .auth-frame__page {
    align-content: center;
    padding: var(--space-7) clamp(var(--space-5), 6cqi, 6rem);
  }

  .auth-frame__page::before {
    inset: 0 auto 0 0;
    width: 0.875rem;
    height: auto;
    background: linear-gradient(to right, var(--color-spine), transparent);
  }

  .auth-frame__theme {
    --color-focus: var(--color-focus-on-rail);
    padding: 0 var(--space-5) var(--space-4);
    background: var(--color-rail);
    border-top: 0;
  }

  .auth-frame__theme-select {
    padding-top: var(--space-3);
    border-top: 1px solid var(--color-rail-divider);
  }
}
</style>
