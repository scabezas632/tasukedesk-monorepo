<script setup lang="ts">
import { computed } from 'vue';
import type { CertificateBrand, CertificateDesign, CertificateSignature } from '@tasuke/sdk';
import { sheetInksOf } from '../../utils/certificate-design';
import type { CertificateLanguage } from '../../utils/certificate-design';
import { CERTIFICATE_SAMPLE, CERTIFICATE_SAMPLE_QR, certificateDay } from '../../utils/certificate-sample';

/**
 * The sheet of a certificate with a sample on it (ADR-0170 §7, presentational). It is drawn here because the API serves the real one (`apps/api/src/knowledge/infrastructure/http/certificate-sheet.ts`):
 * when that changes, this changes too. The wide one is the sheet of the API, 760 px wide, to scale: each measure is written once, times `--u`; the narrow one is its layout of a phone at its real size.
 * The drawing is decorative, inert and hidden from assistive technology; a sentence says what it shows.
 */
const props = defineProps<{
  design: CertificateDesign & { readonly signature: CertificateSignature | null };
  brand: CertificateBrand;
  /** `null` while the product has not named its academy. */
  academyName: string | null;
  /** Where the public certificates are: the sheet names its host beside the code. */
  address: string;
  language: CertificateLanguage;
  annulled: boolean;
  device: 'desktop' | 'phone';
}>();
const { t } = useI18n();

const sample = computed(() => CERTIFICATE_SAMPLE[props.language]);
const academy = computed(() => props.academyName ?? sample.value.academy);
const day = computed(() => certificateDay(new Date(), props.language));
const heading = computed(() => props.design.title[props.language]);
const logo = computed(() => (props.design.header === 'name' ? null : props.brand.logo));
const lines = computed(() => {
  if (props.design.frame === 'classic') return ['thin', 'thick'] as const;
  if (props.design.frame === 'plain') return ['plain'] as const;
  return props.design.header === 'band' ? [] : (['strip'] as const);
});
const CORNERS = ['top left', 'top right', 'bottom left', 'bottom right'] as const;
const signature = computed(() => (props.annulled ? null : props.design.signature));
const medal = computed(() => !props.annulled && props.design.medal);
const host = computed(() => new URL(props.address).host);
const [from, side] = [-4, CERTIFICATE_SAMPLE_QR.size + 8];
const summary = computed(() =>
  t('dojo.certificateDesign.preview.summary', {
    state: t(`dojo.certificateDesign.preview.${props.annulled ? 'annulled' : 'valid'}`).toLowerCase(),
    device: t(`dojo.certificateDesign.preview.${props.device}`).toLowerCase(),
    title: heading.value,
    person: sample.value.person,
    header: t(`dojo.certificateDesign.header.${props.design.header}.label`).toLowerCase(),
    frame: t(`dojo.certificateDesign.frame.${props.design.frame}.label`).toLowerCase(),
  }),
);
</script>

<template>
  <div class="drawing">
    <p
      class="sr-only"
      data-part="sheet-summary"
    >
      {{ summary }}
    </p>
    <div
      class="sheet"
      :class="[`sheet--${design.frame}`, { 'sheet--named': design.header === 'name', 'sheet--annulled': annulled }]"
      :style="sheetInksOf(brand, annulled)"
      data-part="sheet"
      :data-device="device"
      :lang="language"
      aria-hidden="true"
      inert
    >
      <div
        v-if="design.header === 'band'"
        class="band"
        data-part="sheet-band"
      >
        <img
          v-if="logo"
          :src="logo"
          alt=""
        >
        <span v-else>{{ academy }}</span>
      </div>
      <div
        v-else
        class="crest"
        data-part="sheet-crest"
      >
        <img
          v-if="logo"
          :src="logo"
          alt=""
        >
        <span
          v-else
          class="academy"
        >{{ academy }}</span>
      </div>
      <div
        v-if="lines.length > 0"
        class="frame"
      >
        <template
          v-for="line in lines"
          :key="line"
        >
          <i
            class="line"
            :class="`line--${line}`"
            data-part="sheet-line"
            :data-line="line"
          />
          <template v-if="line === 'thin' || line === 'thick'">
            <i
              v-for="corner in CORNERS"
              :key="corner"
              class="corner"
              :class="[`corner--${line}`, corner]"
              data-part="sheet-corner"
            />
          </template>
        </template>
      </div>
      <div class="content">
        <p class="heading">
          {{ heading }}
        </p>
        <template v-if="!annulled">
          <p class="lead">
            {{ sample.certifies }}
          </p>
          <p class="person">
            {{ sample.person }}
          </p>
          <p class="lead">
            {{ sample.passed }}
          </p>
        </template>
        <p class="achieved">
          {{ sample.achieved }}
        </p>
        <p class="version">
          {{ sample.version }}
        </p>
        <div
          class="foot"
          :class="{ 'foot--bare': !annulled && !design.medal, 'foot--annulled': annulled }"
          data-part="sheet-foot"
        >
          <svg
            v-if="medal"
            class="medal"
            data-part="sheet-medal"
            viewBox="0 0 120 150"
          >
            <path
              class="ribbon"
              d="M40 80L20 138L38 133L48 148L66 92zM80 80L100 138L82 133L72 148L54 92z"
            />
            <path
              class="seal"
              d="M105 54A8.1 8.1 0 0 1 102.3 69.4A8.1 8.1 0 0 1 94.5 82.9A8.1 8.1 0 0 1 82.5 93A8.1 8.1 0 0 1 67.8 98.3A8.1 8.1 0 0 1 52.2 98.3A8.1 8.1 0 0 1 37.5 93A8.1 8.1 0 0 1 25.5 82.9A8.1 8.1 0 0 1 17.7 69.4A8.1 8.1 0 0 1 15 54A8.1 8.1 0 0 1 17.7 38.6A8.1 8.1 0 0 1 25.5 25.1A8.1 8.1 0 0 1 37.5 15A8.1 8.1 0 0 1 52.2 9.7A8.1 8.1 0 0 1 67.8 9.7A8.1 8.1 0 0 1 82.5 15A8.1 8.1 0 0 1 94.5 25.1A8.1 8.1 0 0 1 102.3 38.6A8.1 8.1 0 0 1 105 54z"
            />
            <circle
              class="ring"
              cx="60"
              cy="54"
              r="36"
            />
            <circle
              class="ring inner"
              cx="60"
              cy="54"
              r="31"
            />
            <path
              class="star"
              d="M60 35L64.9 47.2L78.1 48.1L68 56.6L71.2 69.4L60 62.4L48.8 69.4L52 56.6L41.9 48.1L55.1 47.2z"
            />
          </svg>
          <dl class="date">
            <dt>{{ sample.date }}</dt>
            <dd>{{ day }}</dd>
          </dl>
          <p
            v-if="annulled"
            class="stamp"
          >
            {{ sample.stamp }}
          </p>
          <dl
            class="issuer"
            :class="{ signed: signature }"
            data-part="sheet-issuer"
          >
            <dt v-if="signature">
              <span v-if="signature.role">{{ signature.role }}</span>
              <span>{{ academy }}</span>
            </dt>
            <dt v-else>
              {{ sample.issuer }}
            </dt>
            <dd>{{ signature?.name ?? academy }}</dd>
          </dl>
          <div
            v-if="!annulled"
            class="qr"
            data-part="sheet-code"
          >
            <svg
              class="code"
              :viewBox="`${from} ${from} ${side} ${side}`"
              shape-rendering="crispEdges"
            >
              <rect
                class="quiet"
                :x="from"
                :y="from"
                :width="side"
                :height="side"
              />
              <path :d="CERTIFICATE_SAMPLE_QR.path" />
            </svg>
            <span><span class="check">{{ sample.check }}</span> <span class="at">{{ sample.at }} <span class="host">{{ host }}</span></span></span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.drawing {
  container-type: inline-size;
  min-width: 0;
}

/* The wide sheet: 760 units across the width of the drawing. Words never go under 12 px, so a small drawing wraps them rather than shrinking them. */
.sheet {
  --u: calc(100cqw / 760);
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: calc(604 * var(--u));
  padding: calc(21 * var(--u));
  overflow: hidden;
  font-family: system-ui, sans-serif;
  line-height: 1.5;
  text-align: center;
  overflow-wrap: anywhere;
  color: var(--sheet-ink);
  background: var(--sheet-paper);
  border: 1px solid var(--color-line);
  border-radius: 6px;
  box-shadow: var(--shadow-raised);
}

.sheet p,
.sheet dl,
.sheet dd {
  max-width: 100%;
  margin: 0;
}

.sheet--annulled {
  min-height: 0;
}

.sheet--annulled img {
  filter: grayscale(1);
}

.band {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: calc(112 * var(--u));
  padding: calc(16 * var(--u)) calc(24 * var(--u));
  font-size: max(12px, calc(32 * var(--u)));
  font-weight: 700;
  line-height: 1.2;
  color: var(--sheet-header-ink);
  background: var(--sheet-header);
}

.sheet--plain .band {
  margin: calc(-2 * var(--u)) calc(-2 * var(--u)) 0;
}

.sheet--none .band {
  margin: calc(-21 * var(--u)) calc(-21 * var(--u)) 0;
}

.band > *,
.crest > * {
  min-width: 0;
}

.band img,
.crest img {
  display: block;
  max-width: min(calc(320 * var(--u)), 100%);
  max-height: calc(64 * var(--u));
  object-fit: contain;
}

.crest {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(21 * var(--u)) calc(39 * var(--u)) 0;
}

.academy {
  font-size: max(12px, calc(30 * var(--u)));
  font-weight: 700;
  line-height: 1.2;
  color: var(--sheet-brand);
}

.sheet--named .crest {
  padding-top: calc(37 * var(--u));
}

.frame i {
  position: absolute;
}

.line--thin {
  inset: calc(21 * var(--u));
  border: 1px solid var(--sheet-thin);
}

.line--thick {
  inset: calc(14 * var(--u));
  border: max(1px, calc(2 * var(--u))) solid var(--sheet-thick);
}

.line--plain {
  inset: calc(18 * var(--u));
  border: 1px solid var(--sheet-brand);
}

.line--strip {
  top: 0;
  right: 0;
  left: 0;
  height: calc(10 * var(--u));
  background: var(--sheet-brand);
}

.corner {
  background: var(--sheet-paper);
  border: 0 solid;
}

.corner--thin {
  --line: 1px;
  width: calc(31 * var(--u));
  height: calc(31 * var(--u));
  border-color: var(--sheet-thin);
}

.corner--thick {
  --line: max(1px, calc(2 * var(--u)));
  width: calc(24 * var(--u));
  height: calc(24 * var(--u));
  border-color: var(--sheet-thick);
}

.corner.top {
  top: calc(14 * var(--u));
  border-bottom-width: var(--line);
}

.corner.bottom {
  bottom: calc(14 * var(--u));
  border-top-width: var(--line);
}

.corner.left {
  left: calc(14 * var(--u));
  border-right-width: var(--line);
}

.corner.right {
  right: calc(14 * var(--u));
  border-left-width: var(--line);
}

.corner.top.left {
  border-bottom-right-radius: 100%;
}

.corner.top.right {
  border-bottom-left-radius: 100%;
}

.corner.bottom.left {
  border-top-right-radius: 100%;
}

.corner.bottom.right {
  border-top-left-radius: 100%;
}

.content {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  padding: calc(20 * var(--u)) calc(39 * var(--u)) calc(17 * var(--u));
  font-size: max(12px, calc(16 * var(--u)));
}

.crest ~ .content {
  padding-top: calc(14 * var(--u));
}

.sheet--named .content {
  padding-top: calc(30 * var(--u));
}

.sheet .heading {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: max(12px, calc(36 * var(--u)));
  line-height: 1.15;
  color: var(--sheet-brand);
}

.sheet--named .heading {
  color: var(--sheet-ink);
}

.sheet--named.sheet--annulled .heading {
  color: var(--sheet-brand);
}

.sheet .lead {
  margin-top: calc(8 * var(--u));
  color: var(--sheet-soft);
}

.sheet .person {
  margin-top: calc(2 * var(--u));
  font-family: Georgia, 'Times New Roman', serif;
  font-size: max(12px, calc(42 * var(--u)));
  font-weight: 700;
  line-height: 1.2;
}

.person::after {
  content: '';
  display: block;
  width: calc(280 * var(--u));
  max-width: 100%;
  height: 1px;
  margin: calc(8 * var(--u)) auto 0;
  background: var(--sheet-thin);
}

.sheet .achieved {
  margin-top: calc(2 * var(--u));
  font-size: max(12px, calc(23 * var(--u)));
  font-weight: 700;
  line-height: 1.3;
}

.sheet--annulled .achieved {
  margin-top: calc(14 * var(--u));
  color: var(--sheet-soft);
}

.sheet .version {
  margin-top: calc(4 * var(--u));
  font-size: max(12px, calc(15 * var(--u)));
  color: var(--sheet-soft);
}

.foot {
  display: grid;
  grid-template-areas: 'medal date issuer qr' 'medal date issuer qr';
  grid-template-columns: clamp(calc(100 * var(--u)), 22%, calc(140 * var(--u))) minmax(0, 1fr) minmax(0, 1fr) clamp(calc(100 * var(--u)), 25%, calc(160 * var(--u)));
  grid-template-rows: auto auto;
  align-self: stretch;
  align-items: end;
  column-gap: calc(16 * var(--u));
  margin-top: auto;
  padding-top: calc(16 * var(--u));
}

.foot--bare {
  grid-template-areas: 'date qr issuer' 'date qr issuer';
  grid-template-columns: minmax(0, 1fr) clamp(calc(100 * var(--u)), 25%, calc(160 * var(--u))) minmax(0, 1fr);
  column-gap: calc(40 * var(--u));
}

.foot--annulled {
  grid-template-areas: 'date stamp issuer' 'date stamp issuer';
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  column-gap: calc(28 * var(--u));
  padding-top: calc(24 * var(--u));
}

.medal {
  grid-area: medal;
  justify-self: center;
  width: calc(100 * var(--u));
  height: calc(125 * var(--u));
}

.ribbon {
  fill: var(--sheet-deep);
}

.seal {
  fill: var(--sheet-brand);
}

.ring {
  fill: none;
  stroke: var(--sheet-paper);
  stroke-width: 2;
}

.inner {
  stroke-width: 1;
  opacity: 0.6;
}

.star {
  fill: var(--sheet-paper);
  stroke: var(--sheet-paper);
  stroke-width: 2;
  stroke-linejoin: round;
}

.foot dl {
  display: grid;
  grid-row-gap: 0;
  grid-template-rows: subgrid;
  align-self: stretch;
  min-width: 0;
}

.date {
  grid-area: date;
}

.issuer {
  grid-area: issuer;
}

.foot dt {
  grid-row: 2;
  align-self: start;
  min-height: calc(52 * var(--u));
  padding-top: calc(4 * var(--u));
  font-size: max(12px, calc(14 * var(--u)));
  line-height: 1.35;
  color: var(--sheet-soft);
}

.foot--annulled dt {
  min-height: 0;
}

.sheet .foot dd {
  grid-row: 1;
  align-self: end;
  padding-bottom: calc(4 * var(--u));
  font-size: max(12px, calc(15 * var(--u)));
  font-weight: 600;
  line-height: 1.3;
  text-wrap: balance;
  border-bottom: 1px solid var(--sheet-rule);
}

.signed dt span {
  display: block;
}

.sheet .signed dd {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: max(12px, calc(19 * var(--u)));
  font-weight: 700;
  line-height: 1.25;
}

.sheet .stamp {
  grid-area: stamp;
  margin-bottom: calc(14 * var(--u));
  padding: calc(6 * var(--u)) calc(18 * var(--u));
  font-size: max(12px, calc(24 * var(--u)));
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--sheet-problem);
  border: max(2px, calc(3 * var(--u))) solid var(--sheet-problem);
  border-radius: calc(8 * var(--u));
  transform: rotate(-7deg);
}

.qr {
  grid-area: qr;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-self: center;
  min-width: 0;
  max-width: 100%;
  font-size: max(12px, calc(13 * var(--u)));
  line-height: 1.3;
  color: var(--sheet-soft);
}

.code {
  flex: none;
  width: calc(98 * var(--u));
  height: calc(98 * var(--u));
}

.quiet {
  fill: var(--sheet-paper);
}

.code path {
  fill: var(--sheet-ink);
}

.qr > span {
  min-width: 0;
}

/* The narrow sheet of the API, at its real size: a unit is a pixel, and these are the measures that change. */
.sheet[data-device='phone'] {
  --u: 1px;
  width: min(360px, 100%);
  min-height: 0;
  margin-inline: auto;
  padding: 16px;

  .band {
    min-height: 84px;
    padding: 12px 16px;
    font-size: 24px;
  }

  &.sheet--none .band {
    margin: -16px -16px 0;
  }

  .band img,
  .crest img {
    max-height: 46px;
  }

  .crest {
    padding: 14px 16px 0;
  }

  &.sheet--named .crest {
    padding-top: 24px;
  }

  .academy {
    font-size: 24px;
  }

  .line--thin {
    inset: 16px;
  }

  .line--thick {
    inset: 11px;
    border-width: 1.5px;
  }

  .line--plain {
    inset: 13px;
  }

  .corner--thin {
    width: 23px;
    height: 23px;
  }

  .corner--thick {
    --line: 1.5px;
    width: 18px;
    height: 18px;
  }

  .corner.top {
    top: 11px;
  }

  .corner.bottom {
    bottom: 11px;
  }

  .corner.left {
    left: 11px;
  }

  .corner.right {
    right: 11px;
  }

  .content {
    padding: 14px 16px;
  }

  &.sheet--named .content {
    padding-top: 18px;
  }

  .heading {
    font-size: 28px;
  }

  .lead {
    font-size: 15px;
  }

  .person {
    font-size: 30px;
  }

  .person::after {
    width: 200px;
  }

  .achieved {
    font-size: 20px;
  }

  .version {
    font-size: 14px;
  }

  .foot {
    grid-template-areas: 'medal medal' 'date issuer' 'date issuer' 'qr qr';
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: auto;
    row-gap: 16px;
    padding-top: 20px;
  }

  .foot--bare {
    grid-template-areas: 'date issuer' 'date issuer' 'qr qr';
    column-gap: 16px;
  }

  .foot--annulled {
    grid-template-areas: 'stamp stamp' 'date issuer' 'date issuer';
    column-gap: 16px;
    row-gap: 28px;
  }

  .stamp {
    justify-self: center;
    margin: 0;
    font-size: 22px;
  }

  .medal {
    width: 82px;
    height: 102px;
  }

  .foot dt {
    min-height: 0;
    font-size: 13px;
  }

  .foot dd {
    font-size: 14px;
  }

  .foot .signed dd {
    font-size: 17px;
  }

  .qr {
    flex-direction: row;
    justify-self: stretch;
    gap: 8px;
    padding-top: 12px;
    text-align: left;
    border-top: 1px solid var(--sheet-thin);
  }

  .check,
  .at {
    display: block;
  }

  .check {
    font-size: 14px;
    font-weight: 600;
    color: var(--sheet-ink);
  }
}
</style>
