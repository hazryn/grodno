<script setup lang="ts">
import type { CitationDto } from '@rodno/shared';

/** Jedno cytowanie: źródło, archiwum i sygnatura, nr aktu lub strona, link, skan i transkrypcja. Tag: <SourceCitationCard>. */
const props = defineProps<{
  citation: CitationDto;
  /** Pokaż, której osoby dotyczy (lista cytowań źródła). */
  showPerson?: boolean;
  /** Pokaż zdarzenie (gdy lista nie jest pogrupowana po zdarzeniach). */
  showEvent?: boolean;
}>();
const emit = defineEmits<{ (e: 'person', id: string): void }>();

const { eventLabel } = useDomainLabels();
const expanded = ref(false);

const c = computed(() => props.citation);
const meta = computed(() => [c.value.source.repository, c.value.source.callNumber].filter(Boolean).join(' · '));
const linkLabel = computed(() => {
  if (!c.value.url) return '';
  try {
    const u = new URL(c.value.url);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.length > 1 ? '/…' : ''}`;
  } catch {
    return c.value.url;
  }
});
const longText = computed(() => (c.value.text?.length ?? 0) > 220);
</script>

<template>
  <div class="rounded-lg border border-slate-200 bg-white p-3 text-sm">
    <div class="flex items-start gap-3">
      <a
        v-if="c.mediaUrl"
        :href="c.mediaUrl"
        target="_blank"
        rel="noopener"
        class="shrink-0"
        :title="$t('sources.openScan')"
      >
        <img :src="c.mediaUrl" alt="" class="h-16 w-12 rounded border border-slate-200 object-cover" />
      </a>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span class="font-medium text-slate-800">{{ c.source.title || $t('sources.untitled') }}</span>
          <span
            v-if="c.quality !== null"
            class="rounded-full px-1.5 py-px text-[10px] font-medium"
            :class="c.quality >= 3 ? 'bg-emerald-100 text-emerald-700' : c.quality === 2 ? 'bg-sky-100 text-sky-700' : 'bg-amber-100 text-amber-700'"
          >
            {{ $t(`sources.quality.q${c.quality}`) }}
          </span>
        </div>
        <p v-if="meta" class="text-xs text-slate-500">{{ meta }}</p>
        <p v-if="showEvent && c.event" class="text-xs text-slate-500">
          {{ eventLabel(c.event.type) }}<template v-if="c.event.date"> · {{ c.event.date }}</template>
        </p>
        <button
          v-if="showPerson && c.person"
          class="text-xs font-medium text-amber-700 hover:underline"
          @click="emit('person', c.person.id)"
        >
          {{ c.person.name }}<template v-if="c.event"> · {{ eventLabel(c.event.type) }}<template v-if="c.event.date"> {{ c.event.date }}</template></template>
        </button>
        <p v-if="c.page" class="mt-0.5 text-xs text-slate-700">{{ c.page }}</p>
        <a
          v-if="c.url"
          :href="c.url"
          target="_blank"
          rel="noopener"
          class="mt-0.5 inline-block max-w-full truncate text-xs text-sky-700 hover:underline"
        >
          {{ linkLabel }}
        </a>
        <p
          v-if="c.text"
          class="mt-1.5 whitespace-pre-line rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-600"
          :class="!expanded && longText ? 'line-clamp-4' : ''"
        >
          {{ c.text }}
        </p>
        <button v-if="longText" class="mt-0.5 text-[11px] text-slate-500 hover:text-slate-800" @click="expanded = !expanded">
          {{ expanded ? $t('sources.less') : $t('sources.more') }}
        </button>
      </div>
      <slot name="actions" />
    </div>
  </div>
</template>
