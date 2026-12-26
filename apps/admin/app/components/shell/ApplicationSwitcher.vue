<script setup lang="ts">
import { useTemplateRef } from 'vue';
import { APPLICATION_HOME, APPLICATION_ICONS } from '../../utils/applications';
import type { ApplicationId } from '../../utils/applications';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';

/**
 * ADR-0170 §8: for who has more than one application the brand is the button that changes it: it opens one row per application, saying what each is for. The rows are links, each to where
 * its application starts, so they open in another tab like any other. With one application there is nothing to choose: the slot, the brand as it is, takes its place. It is not the
 * product switcher, which chooses among the products of the company and stays as it is from one application to the other.
 * `product` is the name of the product the agent stays in after changing, when they do. `bar` is the form of the phone's top bar: the application's name alone, and the rows under the bar
 * over the dimmed page.
 */
defineProps<{ applications: readonly ApplicationId[]; current: ApplicationId; product?: string | undefined; bar?: boolean }>();
const { t } = useI18n();

const menu = useTemplateRef<{ close: (returnFocus?: boolean) => void }>('menu');
/** The focus leaving for somewhere else closes it. With nowhere to go (a press on plain text, or a browser that does not focus what is pressed) the press outside is what closes. */
function onFocusOut(event: FocusEvent): void {
  if (event.relatedTarget instanceof Node && !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) menu.value?.close(false);
}
</script>

<template>
  <div
    v-if="applications.length > 1"
    class="apps"
    :class="{ 'apps--bar': bar }"
    data-part="applications"
    @focusout="onFocusOut"
  >
    <UiMenu
      ref="menu"
      part="application-switcher"
      variant="rail"
      haspopup="false"
      :layer="!bar"
      align="start"
      trigger-class="apps__trigger"
      :panel-class="bar ? 'apps__sheet' : 'apps__pop'"
      :label="t('shell.applications.switch', { application: t(`shell.applications.${current}`) })"
    >
      <template #trigger>
        <img
          class="apps__mark"
          src="/brand/logo-mark-on-dark.webp"
          width="144"
          height="87"
          alt=""
        >
        <span class="apps__brand">
          <span
            v-if="!bar"
            class="apps__tasuke"
          >Tasuke</span>
          <span class="apps__current">{{ t(`shell.applications.${current}`) }}</span>
        </span>
        <UiIcon
          class="apps__chevron"
          name="chevron-down"
          :size="16"
        />
      </template>
      <template #default="{ close }">
        <div
          class="apps__ground"
          data-part="application-ground"
          @click.self="close()"
        >
          <nav
            class="apps__card"
            :aria-label="t('shell.applications.label')"
          >
            <ul class="apps__list">
              <li
                v-for="application in applications"
                :key="application"
              >
                <NuxtLink
                  class="apps__link"
                  :to="APPLICATION_HOME[application]"
                  :data-part="`application-${application}`"
                  :aria-current="application === current ? 'true' : undefined"
                  @click="close()"
                >
                  <span class="apps__icon"><UiIcon :name="APPLICATION_ICONS[application]" /></span>
                  <span class="apps__text">
                    <span class="apps__name">{{ t(`shell.applications.${application}`) }}</span>
                    <span class="apps__line">{{ t(`shell.applications.lines.${application}`) }}</span>
                  </span>
                  <UiIcon
                    v-if="application === current"
                    class="apps__check"
                    name="check"
                    :size="18"
                  />
                </NuxtLink>
              </li>
            </ul>
            <p
              v-if="product"
              class="apps__stays"
            >
              {{ t('shell.applications.stays', { product }) }}
            </p>
          </nav>
        </div>
      </template>
    </UiMenu>
  </div>
  <slot v-else />
</template>

<style scoped>
.apps {
  min-width: 0;
}

.apps :deep(.apps__trigger) {
  min-height: 3.25rem;
  padding-inline: var(--space-1);
  font-family: var(--font-title);
  line-height: var(--leading-tight);
  text-align: start;
}

.apps :deep(.apps__trigger .btn__label) {
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
}

.apps :deep(.apps__trigger[aria-expanded='true']),
.apps--bar :deep(.apps__trigger) {
  background: var(--color-rail-current);
}

/* As wide as leaves room in the rail for the longest name, «Shirase», beside the bell. */
.apps__mark {
  flex: none;
  width: 2rem;
  height: auto;
}

.apps__brand {
  display: grid;
  min-width: 0;
}

.apps__tasuke {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-rail-muted);
}

.apps__current {
  font-size: var(--text-md);
  font-weight: 800;
  white-space: nowrap;
}

/* Its drawing has a margin of its own. */
.apps__chevron {
  flex: none;
  margin-inline: calc(var(--space-1) * -1);
  color: var(--color-rail-muted);
}

.apps--bar :deep(.apps__trigger) {
  min-height: var(--tap);
  padding-inline: var(--space-2);
}

/* The panel lies on a layer of its own, white in the indigo rail: it takes the page's ink and focus ring, not the rail's. */
.apps :deep(.apps__pop),
.apps :deep(.apps__sheet) {
  color: var(--color-ink);
  --color-focus: var(--color-focus-on-surface);
}

.apps :deep(.apps__pop) {
  margin-top: var(--space-1);
  border-color: var(--color-line);
  border-radius: var(--radius-card);
}

/* The phone: all the page under the bar is dimmed, and the card lies at its top. */
.apps :deep(.apps__sheet) {
  position: fixed;
  inset: var(--topbar-height) 0 0;
  z-index: 35;
  overflow-y: auto;
  background: var(--color-scrim);
}

.apps--bar .apps__ground {
  min-height: 100%;
  padding: var(--space-2) var(--space-3);
}

.apps__card {
  width: min(20rem, calc(100vw - 2 * var(--space-2)));
  padding: var(--space-2);
  font-family: var(--font-ui);
}

.apps--bar .apps__card {
  width: auto;
  max-width: 20rem;
  --color-surface: var(--color-surface-pop);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-pop);
}

.apps__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.apps__link {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--tap);
  padding: var(--space-2);
  color: var(--color-ink);
  text-decoration: none;
  border-radius: var(--radius-md);
}

.apps__link:hover {
  background: var(--color-surface-sunken);
}

.apps__link[aria-current='true'] {
  background: var(--color-selected);
}

.apps__icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  color: var(--color-action-text);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.apps__link[aria-current='true'] .apps__icon {
  color: var(--color-action-ink);
  background: var(--color-action);
}

.apps__text {
  display: grid;
  flex: 1;
  min-width: 0;
}

.apps__name {
  font-weight: 700;
}

.apps__line {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.apps__check {
  color: var(--color-action-text);
}

.apps__stays {
  margin: var(--space-2) var(--space-2) var(--space-1);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
