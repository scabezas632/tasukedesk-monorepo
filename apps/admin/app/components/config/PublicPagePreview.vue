<script setup lang="ts">
import { computed } from 'vue';
import type { ResolvedPublicPages } from '@tasuke/sdk';
import { PUBLIC_PAGE_SAMPLE, PUBLIC_PAGE_SIGNALS } from '../../utils/public-page-sample';
import type { PublicPageDevice, PublicPageKind, PublicPageState } from '../../utils/public-page-sample';
import type { PageLanguage } from '../../utils/widget-appearance';
import PublicPageFace from './PublicPageFace.vue';

/**
 * A public page in miniature (ADR-0163 §4, §5): the satisfaction survey or the form of the missing fields, in one of its states, as a phone or a computer shows it. It is drawn here
 * because the API serves the real ones (`apps/api/src/shared/infrastructure/http/public-page.ts`): every size is in `em` of the drawing, so both screens keep the proportions of
 * the page. The drawing is decorative, inert and hidden from assistive technology; a sentence says what it shows.
 */
const props = withDefaults(
  defineProps<{ page: PublicPageKind; appearance: ResolvedPublicPages; theme: 'light' | 'dark'; logoUrl: string | null; productName: string; language: PageLanguage; state?: PublicPageState; device?: PublicPageDevice }>(),
  { state: 'open', device: 'phone' },
);
const { t } = useI18n();
const sample = computed(() => PUBLIC_PAGE_SAMPLE[props.language]);
const texts = computed(() => props.appearance.texts[props.language]);
const colors = computed(() => props.appearance.colors[props.theme]);
const style = computed(() => ({
  '--p-accent': colors.value.accent,
  '--p-accent-ink': colors.value.accentInk,
  '--p-ink': colors.value.ink,
  '--p-surface': colors.value.surface,
  '--p-edge': colors.value.edge,
  '--p-header': colors.value.headerBackground,
  '--p-header-ink': colors.value.headerInk,
  '--p-radius': `${props.appearance.radius}px`,
  '--p-problem': PUBLIC_PAGE_SIGNALS[props.theme].problem,
  '--p-done': PUBLIC_PAGE_SIGNALS[props.theme].done,
}));
const summary = computed(() =>
  t('config.publicPages.preview.summary', {
    page: t(`config.publicPages.preview.page.${props.page}`),
    state: t(`config.publicPages.preview.states.${props.state}`).toLowerCase(),
    device: t(`config.publicPages.preview.devices.${props.device}`).toLowerCase(),
    theme: t(`config.widget.colors.${props.theme}`).toLowerCase(),
    header: t(`config.publicPages.layout.headerOption.${props.appearance.header}.label`).toLowerCase(),
    background: t(`config.publicPages.layout.backgroundOption.${props.appearance.background}.label`).toLowerCase(),
    accent: colors.value.accent,
    radius: props.appearance.radius,
  }),
);
/** A logo that was chosen and is missing leaves the name, as on the page. */
const header = computed(() => (props.appearance.header === 'logo' && props.logoUrl === null ? 'name' : props.appearance.header));
const chosen = computed(() => (props.state === 'low' ? 2 : 4));
const RATINGS = [1, 2, 3, 4, 5] as const;
</script>

<template>
  <div>
    <p
      class="sr-only"
      data-part="preview-summary"
    >
      {{ summary }}
    </p>
    <div
      class="p"
      data-part="page-drawing"
      :data-page="page"
      :data-state="state"
      :data-device="device"
      :data-background="appearance.background"
      :data-theme="theme"
      :lang="language"
      :style="style"
      aria-hidden="true"
      inert
    >
      <div class="p-card">
        <div
          class="p-head"
          :data-header="header"
        >
          <img
            v-if="logoUrl && header !== 'name'"
            class="p-head__logo"
            :src="logoUrl"
            alt=""
          >
          <span v-if="header !== 'logo'">{{ productName }}</span>
        </div>
        <div class="p-body">
          <div
            v-if="state === 'done'"
            class="p-finish"
          >
            <svg
              class="p-tick"
              viewBox="0 0 48 48"
            >
              <circle
                cx="24"
                cy="24"
                r="24"
              />
              <path d="M14 25l7 7 13-15" />
            </svg>
            <strong class="p-title">{{ page === 'survey' ? sample.thanks : sample.complete }}</strong>
            <span class="p-muted">{{ sample.ticket }}</span>
            <template v-if="page === 'survey'">
              <span class="p-text">{{ texts.surveyThanks }}</span>
              <span class="p-text">{{ sample.changeUntil }}</span>
              <span class="p-link">{{ sample.change }}</span>
            </template>
            <span
              v-else
              class="p-text"
            >{{ sample.completeText }}</span>
          </div>
          <template v-else-if="page === 'survey'">
            <strong class="p-title">{{ state === 'closed' ? sample.closed : texts.surveyQuestion }}</strong>
            <span class="p-muted">{{ sample.ticket }}</span>
            <template v-if="state !== 'closed'">
              <span class="p-ratings">
                <span
                  v-for="rating in RATINGS"
                  :key="rating"
                  class="p-rating"
                  :class="{ 'p-rating--chosen': rating === chosen }"
                >
                  <span
                    v-if="appearance.rating === 'numbers'"
                    class="p-number"
                  >{{ rating }}</span>
                  <PublicPageFace
                    v-else
                    class="p-face"
                    :value="rating"
                  />
                </span>
              </span>
              <span class="p-ends"><span>{{ sample.ends[0] }}</span><span>{{ sample.ends[1] }}</span></span>
              <template v-if="state === 'low'">
                <span class="p-label">{{ sample.reasons }}</span>
                <span
                  v-for="reason in sample.reasonList"
                  :key="reason"
                  class="p-check"
                >{{ reason }}</span>
              </template>
              <span class="p-label">{{ sample.comment }}</span>
              <span class="p-field p-field--tall" />
              <span class="p-send">{{ sample.submit }}</span>
            </template>
          </template>
          <template v-else>
            <strong class="p-title">{{ texts.formTitle }}</strong>
            <span class="p-muted">{{ sample.ticket }}</span>
            <span
              v-if="state === 'errors'"
              class="p-message p-message--alert"
            >{{ sample.review }}</span>
            <template v-else>
              <span class="p-text">{{ texts.formIntro }}</span>
              <span class="p-message">{{ sample.help }}</span>
            </template>
            <strong class="p-part">{{ sample.requiredTitle }}</strong>
            <span class="p-label">{{ sample.invoice }}</span>
            <span
              class="p-field"
              :class="{ 'p-field--wrong': state === 'errors' }"
            />
            <span
              v-if="state === 'errors'"
              class="p-problem"
            >{{ sample.missing }}</span>
            <span class="p-label">{{ sample.copy }}</span>
            <span class="p-muted">{{ sample.files }}</span>
            <span class="p-field p-field--file"><span class="p-pick">{{ sample.choose }}</span></span>
            <span class="p-send">{{ sample.send }}</span>
          </template>
          <template v-if="state === 'done' && page === 'form'">
            <strong class="p-part">{{ sample.receivedTitle }}</strong>
            <span class="p-muted">{{ sample.mayStill }}</span>
            <span class="p-received">
              <strong>{{ sample.invoice }}</strong>
              <span class="p-got">{{ sample.received }}</span>
              <span class="p-replace">{{ sample.replace }}</span>
            </span>
            <span class="p-received">
              <strong>{{ sample.copy }}</strong>
              <span class="p-got">{{ sample.received }}</span>
              <span class="p-label">{{ sample.add }}</span>
              <span class="p-muted">{{ sample.moreFiles }}</span>
              <span class="p-field p-field--file"><span class="p-pick">{{ sample.choose }}</span></span>
              <span class="p-replace">{{ sample.replace }}</span>
            </span>
            <span class="p-send">{{ sample.send }}</span>
          </template>
        </div>
        <div class="p-foot">
          {{ texts.footer }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The page in miniature: its own palette, never the panel's, so the admin sees the customer's colours. */
.p {
  --p-scale: 0.8125;
  --p-round: calc(var(--p-radius) * var(--p-scale));
  --p-tint: color-mix(in srgb, var(--p-accent) 10%, var(--p-surface));
  --p-line: color-mix(in srgb, var(--p-ink) 15%, var(--p-surface));
  --p-soft: color-mix(in srgb, var(--p-ink) 68%, var(--p-surface));

  width: 100%;
  max-width: 24.6em;
  min-height: 34em;
  margin-inline: auto;
  overflow: hidden;
  font-family: system-ui, sans-serif;
  font-size: calc(1rem * var(--p-scale));
  line-height: 1.5;
  color: var(--p-ink);
  background: var(--p-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  user-select: none;
}

.p[data-background='brand'] {
  padding: 0.75em;
  background: var(--p-accent);
}

.p[data-device='computer'] {
  --p-scale: 0.5;

  max-width: none;
  padding: 2.5em 1em;
}

.p[data-device='computer'][data-background='tint'] {
  background: var(--p-tint);
}

.p-card {
  max-width: 38em;
  margin-inline: auto;
  overflow: hidden;
  background: var(--p-surface);
}

.p[data-device='computer'] .p-card,
.p[data-background='brand'] .p-card {
  border-radius: calc(var(--p-round) * 1.5);
}

.p[data-device='computer'][data-background='surface'] .p-card {
  border: 1px solid var(--p-line);
}

.p-head {
  display: flex;
  align-items: center;
  gap: 0.75em;
  padding: 0.85em 1em;
  font-weight: 600;
  overflow-wrap: anywhere;
  color: var(--p-header-ink);
  background: var(--p-header);
}

.p-head:not([data-header='band']) {
  padding-block: 1.25em 0;
  color: inherit;
  background: none;
}

.p-head[data-header='logo'] {
  justify-content: center;
}

.p-head__logo {
  display: block;
  max-width: 10em;
  max-height: 2em;
  object-fit: contain;
}

.p-head[data-header='logo'] .p-head__logo {
  max-width: 14em;
  max-height: 3.5em;
}

.p-body,
.p-finish {
  display: grid;
  gap: 0.35em;
  overflow-wrap: anywhere;
}

.p-body {
  padding: 1.25em 1em 1.5em;
}

.p-foot {
  padding: 1em;
  font-size: 0.9em;
  overflow-wrap: anywhere;
  color: var(--p-soft);
  border-top: 1px solid var(--p-line);
}

.p[data-device='computer'] .p-head,
.p[data-device='computer'] .p-body,
.p[data-device='computer'] .p-foot {
  padding-inline: 2em;
}

.p-finish {
  justify-items: center;
  padding-block: 1em;
  text-align: center;
}

.p-tick {
  width: 3.5em;
  height: 3.5em;
  margin-bottom: 0.65em;
  fill: var(--p-done);
}

.p-tick path {
  fill: none;
  stroke: var(--p-surface);
  stroke-width: 4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.p-title {
  font-size: 1.5em;
  line-height: 1.25;
}

.p-part {
  margin-top: 0.75em;
  font-size: 1.05em;
}

.p-muted,
.p-ends {
  font-size: 0.9em;
  color: var(--p-soft);
}

.p-text {
  margin-top: 0.4em;
}

.p-link {
  margin-top: 0.4em;
  color: var(--p-accent);
  text-decoration: underline;
}

.p-received {
  display: grid;
  gap: 0.25em;
  padding-top: 1em;
  margin-top: 0.65em;
  border-top: 1px solid var(--p-line);
}

.p-got {
  font-size: 0.9em;
  color: var(--p-done);
}

.p-got::before {
  content: '✓ ';
}

.p-replace {
  padding-block: 0.5em;
  font-weight: 600;
  color: var(--p-accent);
}

.p-replace::before {
  font-size: 0.75em;
  content: '▶ ';
}

.p-ratings {
  display: flex;
  gap: 0.5em;
  margin-top: 0.75em;
}

.p-rating {
  display: grid;
  flex: 1 1 0;
  place-items: center;
  min-height: 4.5em;
  border: 2px solid var(--p-edge);
  border-radius: var(--p-round);
}

.p-rating--chosen {
  font-weight: 700;
  background: var(--p-tint);
  border-color: var(--p-accent);
}

.p-number {
  font-size: 1.35em;
}

.p-rating--chosen .p-face {
  stroke-width: 2.6;
}

.p-ends {
  display: flex;
  justify-content: space-between;
}

.p-label {
  margin-top: 0.75em;
  font-weight: 600;
}

.p-check {
  display: flex;
  align-items: center;
  gap: 0.6em;
  min-height: 2em;
}

.p-check::before {
  flex: none;
  width: 1.15em;
  height: 1.15em;
  content: '';
  border: 1px solid var(--p-edge);
  border-radius: 0.2em;
}

.p-field {
  display: flex;
  align-items: center;
  min-height: 2.8em;
  padding: 0.5em 0.65em;
  border: 1px solid var(--p-edge);
  border-radius: var(--p-round);
}

.p-field--tall {
  min-height: 6em;
}

.p-field--file {
  border-style: dashed;
}

.p-field--wrong {
  border-color: var(--p-problem);
}

.p-problem {
  color: var(--p-problem);
}

.p-message {
  padding: 0.75em 1em;
  margin-top: 0.5em;
  background: var(--p-tint);
  border: 1px solid transparent;
  border-radius: var(--p-round);
}

.p-message--alert {
  color: var(--p-problem);
  background: none;
  border-color: var(--p-problem);
}

.p-pick {
  padding: 0.35em 0.8em;
  color: var(--p-accent);
  border: 1px solid var(--p-accent);
  border-radius: var(--p-round);
}

.p-send {
  padding: 0.75em 1.5em;
  margin-top: 1em;
  font-weight: 600;
  text-align: center;
  color: var(--p-accent-ink);
  background: var(--p-accent);
  border-radius: var(--p-round);
}

.p[data-device='computer'] .p-send {
  justify-self: start;
}
</style>
