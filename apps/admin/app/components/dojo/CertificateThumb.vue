<script setup lang="ts">
import type { CertificateBrand, CertificateDesign } from '@tasuke/sdk';
import { sheetInksOf } from '../../utils/certificate-design';

/** A header and a frame of a certificate in miniature (presentational), for the card that offers them: the hint of the card says it, so the drawing is only shape and colour. */
defineProps<{ header: CertificateDesign['header']; frame: CertificateDesign['frame']; brand: CertificateBrand }>();
</script>

<template>
  <span
    class="thumb"
    :class="[`thumb--${frame}`, `thumb--${header}`]"
    :style="sheetInksOf(brand, false)"
    :data-header="header"
    :data-frame="frame"
  >
    <span class="thumb__sheet">
      <span
        v-if="header === 'band'"
        class="thumb__band"
      ><span /></span>
      <span
        v-else-if="frame === 'none'"
        class="thumb__strip"
      />
      <template v-if="frame === 'classic'">
        <span class="thumb__line thumb__line--thin" />
        <span class="thumb__line thumb__line--thick" />
        <span
          v-for="corner in ['top left', 'top right', 'bottom left', 'bottom right']"
          :key="corner"
          class="thumb__corner"
          :class="corner"
        />
      </template>
      <span
        v-else-if="frame === 'plain'"
        class="thumb__line thumb__line--plain"
      />
      <span class="thumb__words">
        <span
          v-if="header !== 'band'"
          class="thumb__head"
        />
        <span class="thumb__title" />
        <span class="thumb__text" />
        <span class="thumb__text thumb__text--short" />
      </span>
    </span>
  </span>
</template>

<style scoped>
/* A well around the paper, which is white in both themes. */
.thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 5.75rem;
  background: var(--color-surface-sunken);
}

.thumb__sheet {
  position: relative;
  display: block;
  flex: none;
  width: 104px;
  height: 76px;
  overflow: hidden;
  background: var(--sheet-paper);
  border-radius: 3px;
  box-shadow: var(--shadow-raised);
}

.thumb__sheet > span {
  position: absolute;
}

.thumb__band {
  top: 7px;
  right: 7px;
  left: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 18px;
  background: var(--sheet-header);
}

.thumb--none .thumb__band {
  top: 0;
  right: 0;
  left: 0;
}

.thumb__band span {
  width: 30px;
  height: 9px;
  background: var(--sheet-header-ink);
  border-radius: 3px;
}

.thumb__strip {
  top: 0;
  right: 0;
  left: 0;
  height: 3px;
  background: var(--sheet-brand);
}

.thumb__line--thin {
  inset: 7px;
  border: 1px solid var(--sheet-thin);
}

.thumb__line--thick {
  inset: 4px;
  border: 1.5px solid var(--sheet-thick);
}

.thumb__line--plain {
  inset: 6px;
  border: 1px solid var(--sheet-brand);
}

.thumb__corner {
  width: 8px;
  height: 8px;
  background: var(--sheet-paper);
  border: 0 solid var(--sheet-thick);
}

.thumb__corner.top {
  top: 4px;
  border-bottom-width: 1.5px;
}

.thumb__corner.bottom {
  bottom: 4px;
  border-top-width: 1.5px;
}

.thumb__corner.left {
  left: 4px;
  border-right-width: 1.5px;
}

.thumb__corner.right {
  right: 4px;
  border-left-width: 1.5px;
}

.thumb__corner.top.left {
  border-bottom-right-radius: 100%;
}

.thumb__corner.top.right {
  border-bottom-left-radius: 100%;
}

.thumb__corner.bottom.left {
  border-top-right-radius: 100%;
}

.thumb__corner.bottom.right {
  border-top-left-radius: 100%;
}

.thumb__words {
  inset: 14px 0 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.thumb--band .thumb__words {
  top: 32px;
}

.thumb__words span {
  height: 4px;
  border-radius: 2px;
  background: var(--sheet-rule);
}

.thumb__words .thumb__head {
  width: 30px;
  height: 9px;
  background: var(--sheet-brand);
}

/* The name alone is a line of words, longer and thinner than a logo. */
.thumb--name .thumb__words .thumb__head {
  width: 58px;
  height: 6px;
}

.thumb__title {
  width: 34px;
}

.thumb__words .thumb__title {
  background: var(--sheet-soft);
}

.thumb__text {
  width: 52px;
}

.thumb__text--short {
  width: 40px;
}
</style>
