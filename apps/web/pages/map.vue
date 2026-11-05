<script setup lang="ts">
/**
 * Mapa rodzinna: gdzie rodzina się rodziła, brała śluby, mieszkała, umierała i była chowana. Filtry typów zdarzeń i lat (z odtwarzaniem w czasie), wyszukiwanie osoby lub nazwiska, trasa życia wybranej osoby, lista zdarzeń w klikniętym miejscu albo w kilku miejscach małego klastra.
 */
import {
  MAP_EVENT_GROUPS,
  eventTypeLabel,
  formatGedcomDate,
  mapEventGroup,
  mapEventRank,
  normalizeLocale,
  parseGedcomDate,
  type MapData,
  type MapEventGroup,
  type MapPlaceDto,
} from '@rodno/shared';
import type { GeoCollection, GeoLine, GeoPoint, MapPointProps, RouteStopProps } from '~/utils/mapStyle';
import type { PlaceRow } from '~/components/map/PlacePanel.vue';

definePageMeta({ middleware: 'auth' });

const { t, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const config = useRuntimeConfig();
const api = useApi();
const mapApi = useMapApi();
const { error: toastError } = useToast();

useHead({ title: () => `${t('map.title')} · ${config.public.appTitle as string}` });

const data = shallowRef<MapData | null>(null);
const loading = ref(true);
const failed = ref(false);
const view = ref<{ fit: (b: [[number, number], [number, number]], maxZoom?: number) => void } | null>(null);

const groups = ref<MapEventGroup[]>([...MAP_EVENT_GROUPS]);
const undated = ref(true);
const approx = ref(false);
const query = ref('');
const range = ref<[number, number]>([1700, 2030]);
const personIdx = ref<number | null>(null);
/** Wybrane miejsca: jedno po kliknięciu punktu, kilka po kliknięciu małego klastra. */
const placeIdxs = ref<number[]>([]);
const filtersOpen = ref(false);

const lang = computed(() => normalizeLocale(locale.value));

/** Zakres lat z danych (z marginesem do pełnej dekady). */
const years = computed<[number, number]>(() => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const e of data.value?.events ?? []) {
    const y = e[3];
    if (y === null) continue;
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  if (!Number.isFinite(lo)) return [1700, new Date().getFullYear()];
  return [Math.floor(lo / 10) * 10, Math.max(hi, new Date().getFullYear())];
});

/** Zdarzenia bez daty pokazujemy tylko przy pełnym zakresie lat: przy zawężonym zakresie (i odtwarzaniu w czasie) zasłaniałyby to, co działo się w wybranych latach. */
const showUndated = computed(() => undated.value && range.value[0] <= years.value[0] && range.value[1] >= years.value[1]);

const folded = computed(() => (data.value?.people ?? []).map((p) => foldText(p.name)));

/** Osoby pasujące do wpisanego tekstu (wszystkie słowa muszą wystąpić) albo null, gdy pole jest puste. */
const matched = computed<Set<number> | null>(() => {
  const words = foldText(query.value).split(/\s+/).filter(Boolean);
  if (!words.length || query.value.trim().length < 2) return null;
  const s = new Set<number>();
  folded.value.forEach((f, i) => {
    if (words.every((w) => f.includes(w))) s.add(i);
  });
  return s;
});

/** Indeksy zdarzeń po filtrach. Wybrana osoba: wszystkie jej zdarzenia (trasa ma być pełna). */
const visible = computed<number[]>(() => {
  const d = data.value;
  if (!d) return [];
  const out: number[] = [];
  const sel = personIdx.value;
  const g = new Set(groups.value);
  const [from, to] = range.value;
  const m = matched.value;
  d.events.forEach((e, i) => {
    if (sel !== null) {
      if (e[0] === sel) out.push(i);
      return;
    }
    if (!g.has(mapEventGroup(e[2]))) return;
    if (e[3] === null ? !showUndated.value : e[3] < from || e[3] > to) return;
    if (!approx.value && d.places[e[1]].precision !== 'place') return;
    if (m && !m.has(e[0])) return;
    out.push(i);
  });
  return out;
});

/** Liczby zdarzeń w grupach przy obecnych pozostałych filtrach (do legendy). */
const groupCounts = computed(() => {
  const c = Object.fromEntries(MAP_EVENT_GROUPS.map((g) => [g, 0])) as Record<MapEventGroup, number>;
  const d = data.value;
  if (!d) return c;
  const [from, to] = range.value;
  const m = matched.value;
  for (const e of d.events) {
    if (e[3] === null ? !showUndated.value : e[3] < from || e[3] > to) continue;
    if (!approx.value && d.places[e[1]].precision !== 'place') continue;
    if (m && !m.has(e[0])) continue;
    c[mapEventGroup(e[2])]++;
  }
  return c;
});

const points = computed<GeoCollection<GeoPoint<MapPointProps>>>(() => {
  const d = data.value;
  const features: Array<GeoPoint<MapPointProps>> = [];
  // Przy pokazanej trasie miejsca rysują przystanki trasy (klikalne), zwykłe markery tylko by je zasłaniały.
  if (!d || personIdx.value !== null) return { type: 'FeatureCollection', features };
  const agg = new Map<number, Record<string, number>>();
  for (const i of visible.value) {
    const e = d.events[i];
    const a = agg.get(e[1]) ?? {};
    const g = mapEventGroup(e[2]);
    a[g] = (a[g] ?? 0) + 1;
    agg.set(e[1], a);
  }
  for (const [pi, a] of agg) {
    const p = d.places[pi];
    let n = 0;
    let top = 'other';
    let topN = -1;
    for (const [g, c] of Object.entries(a)) {
      n += c;
      if (c > topN) {
        top = g;
        topN = c;
      }
    }
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: { pi, n, g: top, prec: p.precision } });
  }
  return { type: 'FeatureCollection', features };
});

/** Zdarzenia wybranej osoby w kolejności życia: rok, a bez roku urodzenie na początku i śmierć/pochówek na końcu. */
const routeEvents = computed(() => {
  const d = data.value;
  if (!d || personIdx.value === null) return [];
  const key = (y: number | null, tag: string): number => {
    if (y !== null) return y;
    const r = mapEventRank(tag);
    return r === 0 ? -Infinity : r >= 8 ? Infinity : 1e6;
  };
  return d.events
    .filter((e) => e[0] === personIdx.value)
    .sort((a, b) => key(a[3], a[2]) - key(b[3], b[2]) || mapEventRank(a[2]) - mapEventRank(b[2]));
});

const routeLine = computed<GeoCollection<GeoLine> | null>(() => {
  const d = data.value;
  if (!d || routeEvents.value.length < 2) return null;
  const coords: Array<[number, number]> = [];
  for (const e of routeEvents.value) {
    const p = d.places[e[1]];
    // Miejsce znane tylko z dokładnością do kraju zostaje przystankiem, ale nie rysujemy do niego linii (mylący środek kraju).
    if (p.precision === 'country') continue;
    const last = coords[coords.length - 1];
    if (!last || last[0] !== p.lng || last[1] !== p.lat) coords.push([p.lng, p.lat]);
  }
  if (coords.length < 2) return null;
  return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} }] };
});

const routeStops = computed<GeoCollection<GeoPoint<RouteStopProps>> | null>(() => {
  const d = data.value;
  if (!d || !routeEvents.value.length) return null;
  const byPlace = new Map<number, number[]>();
  routeEvents.value.forEach((e, k) => {
    const arr = byPlace.get(e[1]) ?? [];
    arr.push(k + 1);
    byPlace.set(e[1], arr);
  });
  return {
    type: 'FeatureCollection',
    features: [...byPlace].map(([pi, ks]) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [d.places[pi].lng, d.places[pi].lat] },
      properties: { pi, k: ks.length > 3 ? `${ks[0]}…${ks[ks.length - 1]}` : ks.join(', ') },
    })),
  };
});

const person = computed(() => (personIdx.value !== null ? data.value?.people[personIdx.value] ?? null : null));
const selectedPlaces = computed<MapPlaceDto[]>(() => {
  const d = data.value;
  return d ? placeIdxs.value.map((i) => d.places[i]).filter((p): p is MapPlaceDto => !!p) : [];
});

function dateLabel(raw: string | null, year: number | null): string {
  if (raw) return formatGedcomDate(parseGedcomDate(raw), lang.value) || raw;
  return year !== null ? String(year) : '';
}

const placeRows = computed<PlaceRow[]>(() => {
  const d = data.value;
  if (!d || !placeIdxs.value.length) return [];
  const sel = new Set(placeIdxs.value);
  const many = sel.size > 1;
  return visible.value
    .filter((i) => sel.has(d.events[i][1]))
    .map((i) => {
      const e = d.events[i];
      const p = d.people[e[0]];
      return {
        key: String(i),
        personIdx: e[0],
        personId: p.id,
        name: p.name,
        lifespan: p.lifespan,
        type: eventTypeLabel(e[2], lang.value),
        group: mapEventGroup(e[2]),
        date: dateLabel(e[4], e[3]),
        approx: e[5] === 1,
        place: many ? d.places[e[1]].name : null,
        year: e[3] ?? Infinity,
      };
    })
    .sort((a, b) => a.year - b.year || a.name.localeCompare(b.name))
    .map(({ year: _y, ...r }) => r);
});

const hiddenNoCoords = computed(() => (data.value ? data.value.stats.withPlace - data.value.stats.located : 0));

function boundsOf(coords: Array<[number, number]>): [[number, number], [number, number]] | null {
  if (!coords.length) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lng, lat] of coords) {
    w = Math.min(w, lng);
    e = Math.max(e, lng);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [[w, s], [e, n]];
}

function fitVisible(): void {
  const b = boundsOf(points.value.features.map((f) => f.geometry.coordinates));
  if (b) view.value?.fit(b, 7);
}

function selectPerson(i: number | null): void {
  personIdx.value = i;
  placeIdxs.value = [];
  const id = i !== null ? data.value?.people[i]?.id : undefined;
  if (route.query.p !== id) router.replace({ query: { ...route.query, p: id } });
  if (i === null) return;
  query.value = '';
  nextTick(() => {
    const b = boundsOf((routeStops.value?.features ?? []).map((f) => f.geometry.coordinates));
    if (b) view.value?.fit(b, 10);
    else toastError(t('map.noRoute'));
  });
}

function resetFilters(): void {
  groups.value = [...MAP_EVENT_GROUPS];
  undated.value = true;
  approx.value = false;
  query.value = '';
  range.value = [years.value[0], years.value[1]];
}

onMounted(async () => {
  try {
    const tree = await api.tree(config.public.treeName as string);
    data.value = await mapApi.mapData(tree.id);
    range.value = [years.value[0], years.value[1]];
    const fromUrl = typeof route.query.p === 'string' ? data.value.people.findIndex((p) => p.id === route.query.p) : -1;
    nextTick(() => {
      if (fromUrl >= 0) selectPerson(fromUrl);
      else fitVisible();
    });
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="flex h-[100dvh] flex-col bg-slate-50">
    <header class="z-10 flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 shadow-sm">
      <h1 class="min-w-0 flex-1 truncate text-lg font-bold tracking-tight text-slate-800">
        <span class="text-amber-500">{{ config.public.appTitle }}</span>
        <span class="ml-2 text-sm font-medium text-slate-400">{{ $t('map.title') }}</span>
      </h1>
      <NuxtLink
        :to="localePath('/tree')"
        class="shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-50"
      >
        {{ $t('map.back') }}
      </NuxtLink>
    </header>

    <main class="relative flex-1 overflow-hidden">
      <ClientOnly>
        <MapView ref="view" :points="points" :route="routeLine" :stops="routeStops" @select="(i) => (placeIdxs = i)" />
      </ClientOnly>

      <div v-if="loading" class="absolute inset-0 z-10 flex items-center justify-center bg-white/60 text-sm text-slate-500">
        {{ $t('map.loading') }}
      </div>
      <div v-else-if="failed" class="absolute inset-0 z-10 flex items-center justify-center bg-white/80 px-4 text-center text-sm text-slate-500">
        {{ $t('map.errorLoad') }}
      </div>

      <template v-if="data">
        <!-- wyszukiwanie, trasa i filtry -->
        <div class="pointer-events-none absolute inset-x-4 top-3 z-10 flex flex-col gap-2 sm:right-auto sm:w-96">
          <div class="pointer-events-auto flex gap-2">
            <MapPersonSearch v-model="query" class="min-w-0 flex-1" :people="data.people" :folded="folded" :matching="matched?.size ?? 0" @pick="selectPerson" />
            <button
              type="button"
              class="relative shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-slate-500 shadow-md transition hover:bg-slate-50"
              :class="{ 'text-amber-600': filtersOpen }"
              :aria-expanded="filtersOpen"
              :aria-label="$t('map.filters')"
              :title="$t('map.filters')"
              @click="filtersOpen = !filtersOpen"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="h-5 w-5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75" />
              </svg>
              <span v-if="groups.length < MAP_EVENT_GROUPS.length || approx || !undated" class="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-amber-500" />
            </button>
          </div>

          <div v-if="person" class="pointer-events-auto flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 shadow-md">
            <span class="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-700" />
            <div class="min-w-0 flex-1">
              <p class="text-[11px] font-medium uppercase tracking-wide text-amber-700">{{ $t('map.route') }}</p>
              <NuxtLink :to="localePath({ path: '/tree', query: { p: person.id } })" class="block truncate text-sm font-semibold text-slate-800 hover:text-amber-700">
                {{ person.name }}<span v-if="person.lifespan" class="ml-1 font-normal text-slate-500">({{ person.lifespan }})</span>
              </NuxtLink>
            </div>
            <button type="button" class="shrink-0 rounded-lg p-1 text-amber-700 transition hover:bg-amber-100" :aria-label="$t('map.clearPerson')" @click="selectPerson(null)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="h-5 w-5"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
            </button>
          </div>

          <div v-if="filtersOpen" class="pointer-events-auto max-h-[50vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 shadow-md">
            <p v-if="person" class="mb-2 text-xs text-slate-500">{{ $t('map.filtersOffForRoute') }}</p>
            <MapFilters v-model:groups="groups" v-model:undated="undated" v-model:approx="approx" :counts="groupCounts" @reset="resetFilters" />
          </div>
        </div>

        <!-- oś czasu -->
        <div
          v-if="!person"
          class="absolute inset-x-4 bottom-4 z-10 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-md backdrop-blur sm:right-auto sm:w-[28rem]"
          :class="{ 'hidden sm:block': selectedPlaces.length }"
        >
          <MapTimeline v-model="range" :min="years[0]" :max="years[1]" />
          <p class="mt-1 text-[11px] text-slate-400">
            {{ $t('map.shown', { n: visible.length }) }}<template v-if="hiddenNoCoords"> · {{ $t('map.noCoords', { n: hiddenNoCoords }) }}</template>
          </p>
        </div>

        <!-- panel miejsca: dolny arkusz na telefonie, prawa kolumna na desktopie -->
        <div v-if="selectedPlaces.length" class="pointer-events-none absolute inset-x-0 bottom-0 z-20 sm:inset-y-4 sm:left-auto sm:right-4 sm:flex sm:w-96 sm:flex-col sm:justify-start">
          <MapPlacePanel :places="selectedPlaces" :rows="placeRows" @close="placeIdxs = []" @route="selectPerson" />
        </div>

        <p
          v-if="!data.places.length"
          class="absolute inset-x-4 top-1/2 z-10 -translate-y-1/2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-center text-sm text-slate-500 shadow-md sm:mx-auto sm:max-w-md"
        >
          {{ $t('map.noData') }}
        </p>
      </template>
    </main>
  </div>
</template>
