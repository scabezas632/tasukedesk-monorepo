<script setup lang="ts">
import { computed } from 'vue';

/**
 * A button. Action (navy) is the one look that says "press me for the main thing"; secondary and quiet step back from it; link has no padding of its own, so it lines up with the text it sits beside; icon is a button that is only a picture (give it an `aria-label`); rail is the look on the navy rail, with the focus ring of the rail. The triage colors are never used here.
 * `blocked` is for a move the API refused with a reason: gray with a dashed edge, with the reason in words, and not pressable.
 * With an `href` it is a link in the button's shape: an `<a>` with the same looks and focus ring, for a full navigation on purpose (the sign-in's providers, where the BFF answers with a
 * redirect), never a router link. A link cannot be busy, disabled nor blocked, so those props do nothing there: a move that can be any of them is a button.
 */
const props = withDefaults(defineProps<{ variant?: 'action' | 'secondary' | 'quiet' | 'link' | 'icon' | 'rail'; type?: 'button' | 'submit'; busy?: boolean; disabled?: boolean; blocked?: boolean; blockedReason?: string; href?: string }>(), {
  variant: 'action',
  type: 'button',
  busy: false,
  disabled: false,
  blocked: false,
  blockedReason: undefined,
  href: undefined,
});

const emit = defineEmits<{ click: [event: MouseEvent] }>();

const inert = computed(() => props.disabled || props.busy);
</script>

<template>
  <a
    v-if="href !== undefined"
    class="btn"
    :class="`btn--${variant}`"
    :href="href"
    @click="(event) => emit('click', event)"
  ><span class="btn__label"><slot /></span></a>
  <button
    v-else
    class="btn"
    :class="[`btn--${variant}`, { 'btn--blocked': blocked }]"
    :type="type"
    :disabled="inert || undefined"
    :aria-busy="busy ? 'true' : undefined"
    :aria-disabled="blocked ? 'true' : undefined"
    @click="(event) => (blocked ? event.preventDefault() : emit('click', event))"
  >
    <span class="btn__label"><slot /></span>
    <span
      v-if="blocked && blockedReason"
      class="btn__reason"
    >{{ blockedReason }}</span>
  </button>
</template>

<style scoped>
.btn {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  line-height: var(--leading-tight);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--motion-quick) var(--ease);
}

/*
 * The link form drops the underline every link has (the link look draws its own again below). This rule sets no colour: the ink is the variant's, from its `.btn--*` rule, which
 * outranks the page's `a` rule (base.css), so the label never takes the page's link colour.
 */
.btn:where(a) {
  text-decoration: none;
}

.btn__label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.btn--action {
  background: var(--color-action);
  color: var(--color-action-ink);
}

.btn--action:hover:not(:disabled) {
  background: var(--color-action-hover);
}

.btn--secondary {
  background: var(--color-surface);
  color: var(--color-action-text);
  border-color: var(--color-action-text);
}

.btn--secondary:hover:not(:disabled) {
  background: var(--color-surface-sunken);
}

.btn--quiet {
  background: transparent;
  color: var(--color-action-text);
}

.btn--quiet:hover:not(:disabled) {
  background: var(--color-surface-sunken);
}

.btn--link {
  min-inline-size: 1.5rem; /* WCAG 2.5.8: a target of at least 24 px; its height stays the base tap size */
  padding-inline: 0;
  background: transparent;
  color: var(--color-action-text);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.btn--link:hover:not(:disabled) {
  text-decoration-thickness: 2px;
}

.btn--icon {
  min-inline-size: var(--tap);
  padding-inline: var(--space-1);
  background: transparent;
  color: var(--color-ink-muted);
}

.btn--icon:hover:not(:disabled) {
  color: var(--color-ink);
  background: var(--color-surface-sunken);
}

.btn--rail {
  flex-direction: row;
  justify-content: flex-start;
  inline-size: 100%;
  background: transparent;
  color: var(--color-rail-ink);
}

.btn--rail:hover:not(:disabled) {
  background: var(--color-rail-hover);
}

.btn:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.btn[aria-busy='true'] {
  cursor: progress;
}

.btn--blocked {
  background: var(--blocked-bg);
  color: var(--color-ink);
  border: 1px dashed var(--color-line-strong);
  cursor: not-allowed;
}

.btn__reason {
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-ink);
  text-align: center;
}
</style>
