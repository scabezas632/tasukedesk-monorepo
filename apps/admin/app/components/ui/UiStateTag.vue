<script setup lang="ts">
import UiIcon from './UiIcon.vue';

/**
 * The state of a configuration card, at the trailing edge of its head (DESIGN.md, the Word-And-Mark State Rule): a mark and the word, «Encendido», «Apagado» or «Configurado», never colour alone.
 * «Encendido» and «Configurado» are green, told apart by their mark (a filled dot, a check); «Apagado» is neutral with a hollow dot. A state is never a seal or a tape.
 * «No disponible» (`unavailable`) is what cannot be turned on yet: the neutral ground with a dashed edge and a dashed ring, and the reason beside it, said by the caller.
 * `label` replaces the word where a screen names the same state otherwise («Habilitado» for an AI assistant, ADR-0103 §6); the mark stays the state's.
 */
export type ConfigState = 'on' | 'off' | 'configured' | 'unavailable';
defineProps<{ state: ConfigState; label?: string }>();
const { t } = useI18n();
const MARK: Readonly<Record<ConfigState, 'dot' | 'ring' | 'check'>> = { on: 'dot', off: 'ring', configured: 'check', unavailable: 'ring' };
</script>

<template>
  <span
    class="state-tag"
    :class="`state-tag--${state}`"
    data-part="state-tag"
    :data-state="state"
  >
    <span
      class="state-tag__mark"
      data-part="state-mark"
      :data-mark="MARK[state]"
      aria-hidden="true"
    >
      <UiIcon
        v-if="MARK[state] === 'check'"
        name="check"
        :size="14"
      />
    </span>
    <span data-part="state-word">{{ label ?? t(`common.stateTag.${state}`) }}</span>
  </span>
</template>

<style scoped>
.state-tag {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.5rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid;
  border-radius: var(--radius-sm);
}

.state-tag__mark {
  display: inline-grid;
  place-items: center;
}

.state-tag__mark[data-mark='dot'],
.state-tag__mark[data-mark='ring'] {
  width: 0.5rem;
  height: 0.5rem;
  border: 2px solid;
  border-radius: 50%;
}

.state-tag--on {
  color: var(--color-state-on-ink);
  background: var(--color-state-on-bg);
  border-color: var(--color-state-on-line);
}

.state-tag--on .state-tag__mark {
  color: var(--color-state-on-mark);
  background: var(--color-state-on-mark);
}

.state-tag--off {
  color: var(--color-state-off-ink);
  background: var(--color-state-off-bg);
  border-color: var(--color-state-off-line);
}

.state-tag--off .state-tag__mark {
  color: var(--color-state-off-mark);
}

.state-tag--configured {
  color: var(--color-state-configured-ink);
  background: var(--color-state-configured-bg);
  border-color: var(--color-state-configured-line);
}

.state-tag--configured .state-tag__mark {
  color: var(--color-state-configured-mark);
}

.state-tag--unavailable {
  color: var(--color-state-off-ink);
  background: var(--color-state-off-bg);
  border-color: var(--color-state-off-line);
  border-style: dashed;
}

.state-tag--unavailable .state-tag__mark {
  color: var(--color-state-off-mark);
  border-style: dashed;
}
</style>
