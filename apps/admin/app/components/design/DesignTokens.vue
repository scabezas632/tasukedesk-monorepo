<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import DesignSection from './DesignSection.vue';
import { rootTokenNames, scaleOf, SCALES } from './tokens';
import type { TokenScale } from './tokens';

/**
 * The token scales, drawn from what the browser has loaded: the names are the custom properties of `:root` in assets/css/tokens.css and the values are computed ones, so the catalog cannot say
 * anything the stylesheet does not. How a token is drawn depends on its scale and its name.
 */
const { t } = useI18n();
const tokens = ref<Array<{ name: string; value: string }>>([]);

onMounted(() => {
  const style = getComputedStyle(document.documentElement);
  tokens.value = rootTokenNames(document.styleSheets).map((name) => ({ name, value: style.getPropertyValue(name).trim() }));
});

const of = (scale: TokenScale) => computed(() => tokens.value.filter((token) => scaleOf(token.name) === scale));
const byScale = Object.fromEntries([...SCALES, 'other' as const].map((scale) => [scale, of(scale)])) as Record<TokenScale, ReturnType<typeof of>>;

const isColor = (value: string): boolean => /^(#|rgb|hsl|oklch|color\()/.test(value);
const kind = (name: string): string => {
  if (name === '--hatch') return 'hatch';
  if (name === '--paper-grid') return 'paper';
  if (name === '--shadow-pop') return 'shadow';
  if (name === '--focus-ring' || name === '--focus-offset') return 'focus';
  if (name.startsWith('--radius-')) return 'radius';
  if (name.startsWith('--font-')) return 'font';
  if (name.startsWith('--text-')) return 'size';
  if (name.startsWith('--leading-')) return 'leading';
  if (name.startsWith('--space-')) return 'space';
  if (/^--(rail|detail|band)-width$|^--(tap|row-height|paper-size|control-height)$/.test(name)) return 'length';
  return 'plain';
};
const inkOf = (name: string): string | undefined => (name.startsWith('--triage-') && !name.endsWith('-ink') ? `var(${name}-ink)` : undefined);
</script>

<template>
  <template
    v-for="scale in SCALES"
    :key="scale"
  >
    <DesignSection :id="`tokens-${scale}`">
      <ul class="tokens">
        <li
          v-for="token in byScale[scale].value"
          :key="token.name"
          class="tok"
          :data-design-token="token.name"
        >
          <div class="tok__sample">
            <span
              v-if="kind(token.name) === 'hatch'"
              class="tok__swatch"
              style="background: var(--hatch), var(--blocked-bg)"
            />
            <span
              v-else-if="kind(token.name) === 'paper'"
              class="tok__swatch"
              style="background: var(--paper-grid)"
            />
            <span
              v-else-if="isColor(token.value)"
              class="tok__swatch"
              :style="{ background: `var(${token.name})`, color: inkOf(token.name) }"
            >{{ inkOf(token.name) ? t('design.tokens.ink') : '' }}</span>
            <span
              v-else-if="kind(token.name) === 'font'"
              class="tok__text"
              :style="{ fontFamily: `var(${token.name})` }"
            >{{ t('design.tokens.fontSample') }}</span>
            <span
              v-else-if="kind(token.name) === 'size'"
              class="tok__text"
              :style="{ fontSize: `var(${token.name})` }"
            >{{ t('design.tokens.sizeSample') }}</span>
            <span
              v-else-if="kind(token.name) === 'leading'"
              class="tok__text tok__lines"
              :style="{ lineHeight: `var(${token.name})` }"
            >{{ t('design.tokens.leadingSample') }}</span>
            <span
              v-else-if="kind(token.name) === 'space'"
              class="tok__bar"
              :style="{ width: `var(${token.name})` }"
            />
            <span
              v-else-if="kind(token.name) === 'length'"
              class="tok__bar tok__bar--long"
              :style="{ width: `min(var(${token.name}), 100%)` }"
            />
            <span
              v-else-if="kind(token.name) === 'radius'"
              class="tok__box"
              :style="{ borderRadius: `var(${token.name})` }"
            />
            <span
              v-else-if="kind(token.name) === 'shadow'"
              class="tok__box"
              :style="{ boxShadow: `var(${token.name})` }"
            />
            <span
              v-else-if="kind(token.name) === 'focus'"
              class="tok__box"
              style="outline: var(--focus-ring); outline-offset: var(--focus-offset)"
            />
          </div>
          <code class="tok__name">{{ token.name }}</code>
          <span class="tok__value">{{ token.value }}</span>
        </li>
      </ul>
    </DesignSection>
  </template>
  <DesignSection
    v-if="byScale.other.value.length > 0"
    id="tokens-other"
  >
    <ul class="tokens">
      <li
        v-for="token in byScale.other.value"
        :key="token.name"
        class="tok"
        :data-design-token="token.name"
      >
        <code class="tok__name">{{ token.name }}</code>
        <span class="tok__value">{{ token.value }}</span>
      </li>
    </ul>
  </DesignSection>
</template>

<style scoped>
.tokens {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.5rem), 1fr));
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tok {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.tok__sample {
  display: flex;
  align-items: center;
  min-height: 3.5rem;
  min-width: 0;
  overflow: hidden;
}

.tok__swatch {
  display: grid;
  place-items: center;
  width: 100%;
  min-height: 3.5rem;
  font-family: var(--font-title);
  font-weight: 700;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.tok__text {
  overflow-wrap: anywhere;
}

.tok__lines {
  white-space: pre-line;
}

.tok__bar {
  display: block;
  height: 0.75rem;
  background: var(--color-action);
  border-radius: var(--radius-sm);
}

.tok__box {
  display: block;
  width: 3.5rem;
  height: 3rem;
  margin: var(--space-1);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
}

.tok__name {
  font-size: var(--text-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.tok__value {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}
</style>
