<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { Completer, CompleterList, IssuedCertificate } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { createKeyedPagedList } from '../../utils/paged-list';
import type { KeyedPagedList } from '../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import CertificateAnnulment from './CertificateAnnulment.vue';
import { contactName } from '../../utils/frozen-data';

/**
 * ADR-0170 §9: who completed an article, a course or a path of courses, or who passed its exam (`exam`), the last one first, for whoever publishes in its product. A contact is a page of Desk: only
 * somebody with a role there in the product is taken to it (`contacts`). Whoever the contacts no longer name still counts, and is not listed. Beside each one, the certificate they opened, if
 * any, and its annulment (§7).
 */
const props = defineProps<{ kind: 'article' | 'course' | 'path'; id: string; exam?: boolean; contacts?: boolean }>();
const { t, te, locale } = useI18n();
const api = useApi();
const PAGE = 20;
const ROUTES = { article: 'articles', course: 'courses', path: 'learning-paths' } as const;
const words = computed(() => `dojo.completers.${props.exam ? 'exam' : props.kind}`);

const total = ref(0);
const list = shallowRef<KeyedPagedList<Completer>>();
watch(
  () => (props.exam ? `/api/knowledge/exams/${props.kind}/${encodeURIComponent(props.id)}/passes` : `/api/knowledge/${ROUTES[props.kind]}/${encodeURIComponent(props.id)}/completions`),
  (url) => {
    const mine: KeyedPagedList<Completer> = createKeyedPagedList<Completer>({
      api: async <T>(page: string): Promise<T> => {
        const read = await api<CompleterList>(page);
        if (list.value === mine) total.value = read.total;
        return read as T;
      },
      url,
      limit: PAGE,
      keyOf: ({ contactId }) => contactId,
    });
    list.value = mine;
    void mine.load();
  },
  { immediate: true },
);
const said = (error: unknown): string => t(problemMessageKey(problemCode(error), (key) => te(key)));
const about = ({ company, completedAt }: Completer): string => [company, formatDate(completedAt, locale.value)].filter(Boolean).join(', ');

const root = useTemplateRef<HTMLElement>('root');
const heading = useTemplateRef<HTMLElement>('heading');
const certificateState = ({ issuedAt, annulment }: IssuedCertificate): string =>
  annulment === null
    ? t('dojo.completers.certificate.issued', { date: formatDate(issuedAt, locale.value) })
    : t('dojo.completers.certificate.annulled', { date: formatDate(annulment.at, locale.value), reason: annulment.reason });
/** The certificate the open question is about, and whose it is. */
const asking = shallowRef<{ id: string; name: string }>();
function ask({ name, certificate }: Completer): void {
  if (certificate !== null) asking.value = { id: certificate.id, name };
}
/** Closes the question. Once the certificate is annulled the button that opened it is gone, and the focus goes to what the list says in its place. */
async function close(): Promise<void> {
  const id = asking.value?.id;
  asking.value = undefined;
  await nextTick();
  const line = root.value?.querySelector<HTMLElement>(`[data-certificate="${id}"]`);
  if (line?.parentElement?.querySelector('button') === null) line.focus();
  else if (line === null) heading.value?.focus();
}
function annulled(certificate: IssuedCertificate): void {
  const rows = list.value?.state;
  if (rows !== undefined) rows.items = rows.items.map((row) => (row.certificate?.id === certificate.id ? { ...row, certificate } : row));
  pushToast({ kind: 'success', message: t('dojo.completers.certificate.done') });
  if (asking.value?.id === certificate.id) void close();
}
</script>

<template>
  <section
    v-if="list"
    ref="root"
    class="cfg-card completers"
    data-part="completers"
  >
    <h2
      ref="heading"
      tabindex="-1"
    >
      {{ t(`${words}.title`) }}
    </h2>
    <p
      v-if="list.state.status === 'loading'"
      class="cfg-muted"
      role="status"
    >
      {{ t('common.loading') }}
    </p>
    <UiNotice
      v-else-if="list.state.status === 'error'"
      tone="error"
      compact
    >
      {{ said(list.state.error) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="completers-retry"
          @click="list.load()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <template v-else>
      <p
        class="cfg-muted"
        data-part="completers-count"
      >
        {{ total === 0 ? t(`${words}.none`) : t(`${words}.count`, { count: total }, total) }}
      </p>
      <ul
        v-if="list.state.items.length > 0"
        class="completers__list"
      >
        <li
          v-for="person in list.state.items"
          :key="person.contactId"
          data-part="completer"
        >
          <NuxtLink
            v-if="contacts"
            class="completers__name completers__link"
            data-part="completer-name"
            :to="`/contacts/${person.contactId}`"
          >
            {{ contactName(person.name, person, t) }}
          </NuxtLink>
          <span
            v-else
            class="completers__name"
            data-part="completer-name"
          >{{ contactName(person.name, person, t) }}</span>
          <span class="completers__about">{{ about(person) }}</span>
          <div
            v-if="person.certificate"
            class="completers__certificate"
          >
            <span
              class="completers__about"
              tabindex="-1"
              data-part="completer-certificate"
              :data-certificate="person.certificate.id"
            >{{ certificateState(person.certificate) }}</span>
            <UiButton
              v-if="person.certificate.annulment === null"
              class="completers__annul"
              variant="quiet"
              :aria-label="t('dojo.completers.certificate.annulOf', { name: person.name })"
              data-part="completer-annul"
              @click="ask(person)"
            >
              {{ t('dojo.completers.certificate.annul') }}
            </UiButton>
          </div>
        </li>
      </ul>
      <UiNotice
        v-if="list.state.loadMoreError !== undefined"
        tone="error"
        compact
      >
        {{ said(list.state.loadMoreError) }}
      </UiNotice>
      <div v-if="list.state.nextCursor !== null">
        <UiButton
          variant="secondary"
          :busy="list.state.loadingMore"
          data-part="completers-more"
          @click="list.loadMore()"
        >
          {{ t('dojo.completers.more') }}
        </UiButton>
      </div>
    </template>
    <CertificateAnnulment
      :of="asking"
      @annulled="annulled"
      @outdated="list.reload()"
      @close="close"
    />
  </section>
</template>

<style scoped>
.completers {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.completers h2,
.completers p {
  margin: 0;
}

.completers h2 {
  font-size: var(--text-md);
}

.completers__list {
  display: grid;
  gap: var(--space-2);
  max-height: 20rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.completers__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.completers__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
}

/* The button stays whole beside what it is about; where both do not fit, it goes under it, at the end. */
.completers__certificate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-2);
}

.completers__annul {
  margin-inline-start: auto;
}

.completers__about {
  display: block;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}
</style>
