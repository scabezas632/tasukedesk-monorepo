<script setup lang="ts">
/**
 * DESIGN.md, «An editor of Dojo»: a bar that stays at the top (`lead`: the way back and what the thing is now; `status` and `actions` at its end; `alert` under it), what is written on the
 * canvas (the default slot) and, beside it where there is room or under it, the rest (`side`). On a phone the actions go to the foot of the window, always in sight. It only places what it
 * is given.
 */
defineSlots<{ lead?: () => unknown; status?: () => unknown; actions?: () => unknown; alert?: () => unknown; default: () => unknown; side?: () => unknown }>();
</script>

<template>
  <div
    class="frame"
    data-editor-frame
  >
    <div class="frame__head">
      <div class="frame__bar">
        <div class="frame__lead">
          <slot name="lead" />
        </div>
        <div
          v-if="$slots.actions"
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
    <div class="frame__body">
      <div class="frame__grid">
        <div class="frame__page">
          <slot />
        </div>
        <div
          v-if="$slots.side"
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
/* What takes the focus stops under the bar, never behind it (and on a phone above the actions). */
:global(:root:has([data-editor-frame])) {
  scroll-padding-block-start: 8rem;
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
