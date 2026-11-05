<script setup lang="ts">
/**
 * Panel miejsca: lista zdarzeń (po filtrach) z linkiem do osoby na drzewie i przyciskiem trasy życia. Obsługuje też kilka miejsc naraz (kliknięty mały klaster): wtedy przy zdarzeniu widać nazwę miejsca. Na telefonie dolny arkusz, na desktopie panel z prawej. Tag: <MapPlacePanel>.
 */
import type { MapEventGroup, MapPlaceDto } from '@rodno/shared';

export type PlaceRow = {
  key: string;
  personIdx: number;
  personId: string;
  name: string;
  lifespan: string | null;
  type: string;
  group: MapEventGroup;
  date: string;
  approx: boolean;
  /** Nazwa miejsca, gdy panel pokazuje kilka miejsc naraz. */
  place: string | null;
};

const props = defineProps<{ places: MapPlaceDto[]; rows: PlaceRow[] }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'route', personIdx: number): void }>();
const localePath = useLocalePath();

const LIMIT = 300;
const shown = computed(() => props.rows.slice(0, LIMIT));
const single = computed(() => (props.places.length === 1 ? props.places[0] : null));
const title = computed(() => single.value?.name ?? props.places.map((p) => p.name).join(', '));
</script>

<template>
  <section
    class="pointer-events-auto flex max-h-[55vh] flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:max-h-full sm:rounded-2xl"
    :aria-label="title"
  >
    <header class="flex items-start gap-3 border-b border-slate-100 px-4 py-3">
      <div class="min-w-0 flex-1">
        <h2 class="line-clamp-3 text-sm font-semibold text-slate-800">{{ title }}</h2>
        <p class="mt-0.5 text-xs text-slate-400">
          <template v-if="!single">{{ $t('map.placesCount', { n: places.length }, places.length) }} · </template>
          {{ $t('map.eventsCount', { n: rows.length }, rows.length) }}
          <template v-if="single && single.precision !== 'place'"> · {{ $t(`map.precision.${single.precision}`) }}</template>
        </p>
      </div>
      <button
        type="button"
        class="-mr-1 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
        :aria-label="$t('map.close')"
        @click="emit('close')"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
      </button>
    </header>
    <ul class="flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain">
      <li v-for="r in shown" :key="r.key" class="flex items-start gap-3 px-4 py-2.5">
        <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" :style="{ background: MAP_GROUP_COLORS[r.group] }" />
        <div class="min-w-0 flex-1">
          <NuxtLink :to="localePath({ path: '/tree', query: { p: r.personId } })" class="block truncate text-sm font-medium text-slate-700 hover:text-amber-700">
            {{ r.name }}
          </NuxtLink>
          <p class="text-xs text-slate-500">
            {{ r.type }}<template v-if="r.date"> · {{ r.date }}</template>
            <template v-if="r.place"> · {{ r.place }}</template>
            <template v-if="r.lifespan"> · <span class="text-slate-400">{{ r.lifespan }}</span></template>
          </p>
          <p v-if="r.approx" class="text-[11px] text-slate-400">{{ $t('map.approxBurial') }}</p>
        </div>
        <button
          type="button"
          class="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:border-amber-300 hover:text-amber-700"
          @click="emit('route', r.personIdx)"
        >
          {{ $t('map.showRoute') }}
        </button>
      </li>
    </ul>
    <p v-if="rows.length > LIMIT" class="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
      {{ $t('map.more', { n: rows.length - LIMIT }) }}
    </p>
  </section>
</template>
