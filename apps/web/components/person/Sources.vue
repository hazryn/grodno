<script setup lang="ts">
import type { CitationDto, IndividualDto } from '@rodno/shared';

/** Sekcja „Źródła” w karcie osoby: cytowania pogrupowane na ogólne i przy zdarzeniach. Tag: <PersonSources>. */
const props = defineProps<{ person: IndividualDto }>();

const api = useApi();
const { eventLabel } = useDomainLabels();
const citations = ref<CitationDto[]>([]);

async function load() {
  try {
    citations.value = await api.citations(props.person.id);
  } catch {
    citations.value = [];
  }
}
watch(() => props.person.id, load, { immediate: true });
defineExpose({ reload: load });

/** Grupy: najpierw ogólne (osoba), potem zdarzenia w kolejności osi czasu. */
const groups = computed(() => {
  const order = new Map(props.person.events.map((e, i) => [e.id, i]));
  const map = new Map<string, { key: string; label: string; items: CitationDto[]; idx: number }>();
  for (const c of citations.value) {
    const key = c.eventId ?? 'person';
    const label = c.event ? [eventLabel(c.event.type), c.event.date].filter(Boolean).join(' · ') : '';
    const g = map.get(key) ?? { key, label, items: [], idx: c.eventId ? order.get(c.eventId) ?? 999 : -1 };
    g.items.push(c);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.idx - b.idx);
});
</script>

<template>
  <section v-if="citations.length">
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('sources.sectionTitle') }}</h3>
    <div class="space-y-3">
      <div v-for="g in groups" :key="g.key">
        <p class="mb-1 text-xs font-medium text-slate-500">{{ g.key === 'person' ? $t('sources.general') : g.label }}</p>
        <div class="space-y-2">
          <SourceCitationCard v-for="c in g.items" :key="c.id" :citation="c" />
        </div>
      </div>
    </div>
  </section>
</template>
