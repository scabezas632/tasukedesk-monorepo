<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue';

/**
 * DESIGN.md, «An editor of Dojo»: a bar that stays at the top (`lead`: the way back and what the thing is now; `status` and `actions` at its end; `alert` under it), what is written on the
 * canvas (the default slot) and, beside it where there is room or under it, the rest (`side`). On a phone the actions go to the foot of the window, always in sight. It only places what it
 * is given. `only`: one of the two halves alone, both kept (`top` stays over either); `narrow`: there is no room for them side by side. It tells the page where its bar ends as it sticks and
 * how tall the actions at the foot of a phone are, so that what sticks or is scrolled to under them stays clear (`--editor-stick`, `--editor-frame-foot`).
 */
defineProps<{ only?: 'page' | 'side' | undefined }>();
const emit = defineEmits<{ narrow: [narrow: boolean] }>();
defineSlots<{ top?: () => unknown; lead?: () => unknown; status?: () => unknown; actions?: () => unknown; alert?: () => unknown; default: () => unknown; side?: () => unknown }>();

/** The width the two columns need (the container query below). */
const BESIDE_REM = 60;
const head = useTemplateRef<HTMLElement>('head');
const body = useTemplateRef<HTMLElement>('body');
const end = useTemplateRef<HTMLElement>('end');
let watching: ResizeObserver | undefined;
const page = (name: string, value: string): void => document.documentElement.style.setProperty(name, value);
function measure(): void {
  if (head.value === null || body.value === null) return;
  page('--editor-stick', `${String((parseFloat(getComputedStyle(head.value).top) || 0) + head.value.offsetHeight)}px`);
  const foot = end.value !== null && getComputedStyle(end.value).position === 'fixed' ? end.value.offsetHeight : 0;
  page('--editor-frame-foot', `${String(foot)}px`);
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  if (body.value.clientWidth > 0) emit('narrow', body.value.clientWidth < BESIDE_REM * rem);
}
onMounted(() => {
  if (typeof ResizeObserver === 'undefined') return;
  watching = new ResizeObserver(measure);
  for (const element of [head.value, body.value, end.value]) if (element !== null) watching.observe(element);
});
onBeforeUnmount(() => {
  watching?.disconnect();
  document.documentElement.style.removeProperty('--editor-stick');
  document.documentElement.style.removeProperty('--editor-frame-foot');
});
</script>

<template>
  <div
    class="frame"
    data-editor-frame
  >
    <div
      ref="head"
      class="frame__head"
    >
      <div class="frame__bar">
        <div class="frame__lead">
          <slot name="lead" />
        </div>
        <div
          v-if="$slots.actions"
          ref="end"
          class="frame__end"
          data-part="editor-actions"
        >
          <span class="frame__status"><slot name="status" /></span>
          <div class="frame__actions">
            <slot name="actions" />
          </div>
        </div>
      </div>
      <div
        v-if="$slots.alert"
        class="frame__alert"
      >
        <slot name="alert" />
      </div>
    </div>
    <div
      v-if="$slots.top"
      class="frame__top"
    >
      <slot name="top" />
    </div>
    <div
      ref="body"
      class="frame__body"
    >
      <div class="frame__grid">
        <div
          v-show="only !== 'side'"
          class="frame__page"
          data-part="editor-page"
        >
          <slot />
        </div>
        <div
          v-if="$slots.side"
          v-show="only !== 'page'"
          class="frame__side"
          data-part="editor-side"
        >
          <slot name="side" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* What takes the focus stops under the bar and the tools of a text that stick below it, never behind them (and on a phone above the actions). */
:global(:root:has([data-editor-frame])) {
  scroll-padding-block-start: calc(var(--editor-stick, 5rem) + 3.75rem);
}

.frame {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: calc(100vh - var(--work-inset));
}

.frame__head {
  position: sticky;
  inset-block-start: var(--work-inset);
  z-index: 2;
  background: var(--color-surface);
  border-block-end: 1px solid var(--color-line);
  border-start-start-radius: var(--radius-work);
}

.frame__bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  min-height: 4rem;
  padding: var(--space-2) var(--space-5);
}

.frame__lead {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  align-items: center;
  min-width: 0;
}

.frame__end {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: flex-end;
  margin-inline-start: auto;
}

.frame__status {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.frame__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  justify-content: flex-end;
}

.frame__alert:empty {
  display: none;
}

.frame__alert {
  padding: 0 var(--space-5) var(--space-2);
}

.frame__top:empty {
  display: none;
}

.frame__top {
  display: grid;
  padding: var(--space-3) var(--space-3) 0;
}

.frame__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  container: editor-frame / inline-size;
}

.frame__grid {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
}

.frame__page,
.frame__side {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-content: start;
  min-width: 0;
}

.frame__page {
  padding: var(--space-5) var(--space-5) var(--space-6);
}

.frame__side {
  padding: var(--space-5);
  background: var(--color-surface);
  border-block-start: 1px solid var(--color-line);
}

@container editor-frame (min-width: 60rem) {
  .frame__grid {
    grid-template-columns: minmax(0, 1fr) minmax(18rem, 25rem);
    align-content: stretch;
  }

  .frame__side {
    border-block-start: 0;
    border-inline-start: 1px solid var(--color-line);
  }
}

@media (max-width: 63.99rem) {
  .frame {
    min-height: calc(100vh - var(--topbar-height));
  }

  .frame__head {
    inset-block-start: var(--topbar-height);
    border-start-start-radius: 0;
  }
}

@media (max-width: 47.99rem) {
  :global(:root:has([data-editor-frame])) {
    scroll-padding-block-end: 8rem;
  }

  .frame {
    padding-block-end: 6rem;
  }

  .frame__bar,
  .frame__alert {
    padding-inline: var(--space-3);
  }

  .frame__bar {
    min-height: 3.5rem;
  }

  .frame__end {
    position: fixed;
    inset-inline: 0;
    inset-block-end: 0;
    z-index: 2;
    gap: var(--space-1) var(--space-3);
    padding: var(--space-2) var(--space-3);
    background: var(--color-surface);
    border-block-start: 1px solid var(--color-line);
  }

  /* The buttons are always in sight: the page does not move when they take the focus. */
  .frame__actions :deep(button) {
    scroll-margin-block: 8rem -8rem;
  }

  .frame__status:empty {
    display: none;
  }

  .frame__page,
  .frame__side {
    padding-inline: var(--space-3);
  }
}
</style>
