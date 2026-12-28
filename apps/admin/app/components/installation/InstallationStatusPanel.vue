<script setup lang="ts">
import { computed } from 'vue';
import { zoneOption } from '../../utils/format';
import type { InstallationStatus } from '@tasuke/sdk';
import { checksOf, copyableFacts } from '../../utils/installation';
import InstallationCopyField from './InstallationCopyField.vue';

/**
 * ADR-0052 §5, the «Instalación» page of a self-hosted installation (presentational): the outcome of the install diagnosis (the checks of `doctor`, said in words, with the
 * cause and the fix of every problem), and the return addresses to copy into the OAuth clients (the Gmail client has its own panel). Never a secret: the API sends none.
 */
const props = defineProps<{ status: InstallationStatus }>();
const { t, te, locale } = useI18n();

const checks = computed(() => checksOf(props.status.findings));
const statusWord = (status: string): string => (te(`installation.status.${status}`) ? t(`installation.status.${status}`) : status);
const summaryKey = computed(() => `installation.summary.${props.status.summary}`);
const checkedAt = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium', ...zoneOption() }).format(new Date(props.status.checkedAt)));
</script>

<template>
  <div class="install">
    <section
      class="install__card"
      aria-labelledby="install-checks"
    >
      <header class="install__head">
        <h2 id="install-checks">
          {{ t('installation.checks') }}
        </h2>
        <p class="cfg-muted">
          {{ t('installation.checkedAt', { time: checkedAt }) }}
        </p>
      </header>
      <p
        class="install__summary"
        :data-summary="status.summary"
        data-part="summary"
      >
        {{ te(summaryKey) ? t(summaryKey) : status.summary }}
      </p>
      <ul class="install__checks">
        <li
          v-for="check in checks"
          :key="check.check"
          class="install__check"
          data-part="check"
          :data-check="check.check"
        >
          <h3 class="install__check-title">
            {{ check.title }}
            <span
              class="cfg-tag"
              :class="{ 'cfg-tag--archived': check.status === 'fail' || check.status === 'warn' }"
              data-part="state"
            >{{ statusWord(check.status) }}</span>
          </h3>
          <ul class="install__findings">
            <li
              v-for="(item, index) in check.findings"
              :key="`${item.code}-${index}`"
              :data-code="item.code"
            >
              <p>
                <span
                  v-if="check.findings.length > 1"
                  class="cfg-muted"
                >{{ statusWord(item.status) }}: </span>{{ item.text }}
              </p>
              <dl
                v-if="item.cause || item.fix"
                class="install__problem"
              >
                <template v-if="item.cause">
                  <dt>{{ t('installation.cause') }}</dt>
                  <dd>{{ item.cause }}</dd>
                </template>
                <template v-if="item.fix">
                  <dt>{{ t('installation.fix') }}</dt>
                  <dd>{{ item.fix }}</dd>
                </template>
              </dl>
              <dl
                v-if="Object.keys(item.facts).length > 0"
                class="install__facts"
              >
                <template
                  v-for="fact in copyableFacts(item.facts)"
                  :key="fact.key"
                >
                  <dt>{{ fact.key }}</dt>
                  <dd v-if="fact.text !== undefined">
                    {{ fact.text }}
                  </dd>
                  <dd
                    v-for="value in fact.copy"
                    :key="value"
                  >
                    <InstallationCopyField
                      :label="`${check.title}: ${fact.key}`"
                      :value="value"
                    />
                  </dd>
                </template>
              </dl>
            </li>
          </ul>
        </li>
      </ul>
      <p class="cfg-muted install__note">
        {{ t('installation.languageNote') }}
      </p>
    </section>

    <section
      class="install__card"
      aria-labelledby="install-addresses"
    >
      <h2 id="install-addresses">
        {{ t('installation.addresses.title') }}
      </h2>
      <p>{{ t('installation.addresses.text') }}</p>
      <p v-if="status.publicUrl === null">
        {{ t('installation.addresses.unset') }}
      </p>
      <div
        v-if="status.publicUrl !== null"
        class="install__address"
        data-part="address-public-url"
      >
        <h3>{{ t('installation.addresses.publicUrl') }}</h3>
        <InstallationCopyField
          :label="t('installation.addresses.publicUrl')"
          :value="status.publicUrl"
        />
      </div>
      <div
        v-if="status.redirectUris.signIn !== null"
        class="install__address"
        data-part="address-sign-in"
      >
        <h3>{{ t('installation.addresses.signIn') }}</h3>
        <p class="cfg-muted">
          {{ t('installation.addresses.signInHelp') }}
        </p>
        <InstallationCopyField
          :label="t('installation.addresses.signIn')"
          :value="status.redirectUris.signIn"
        />
      </div>
      <div
        v-if="status.redirectUris.mailboxes !== null"
        class="install__address"
        data-part="address-mailboxes"
      >
        <h3>{{ t('installation.addresses.mailboxes') }}</h3>
        <p class="cfg-muted">
          {{ t('installation.addresses.mailboxesHelp') }}
        </p>
        <InstallationCopyField
          :label="t('installation.addresses.mailboxes')"
          :value="status.redirectUris.mailboxes"
        />
      </div>
    </section>

  </div>
</template>

<style scoped>
.install {
  display: grid;
  gap: var(--space-4);
}

.install__card {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere; /* a finding names folders and variables, wider than a phone when they do not break */
}

.install__card h2 {
  font-size: var(--text-lg);
}

.install__card h3 {
  font-size: var(--text-md);
}

.install__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.install__summary {
  font-weight: 700;
}

.install__checks,
.install__findings {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.install__check {
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-line);
}

.install__check-title .cfg-tag {
  vertical-align: middle;
}

.install__problem,
.install__facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  margin: var(--space-2) 0 0;
}

.install__problem dt,
.install__facts dt {
  font-weight: 600;
}

.install__problem dd,
.install__facts dd {
  grid-column: 2;
  margin: 0;
}

.install__address {
  display: grid;
  gap: var(--space-1);
}

.install__note {
  font-size: var(--text-sm);
}

@media (max-width: 40rem) {
  .install__problem,
  .install__facts {
    grid-template-columns: minmax(0, 1fr);
  }

  .install__problem dd,
  .install__facts dd {
    grid-column: 1;
  }
}
</style>
