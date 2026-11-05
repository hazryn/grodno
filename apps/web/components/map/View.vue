<script setup lang="ts">
/**
 * Płótno MapLibre: miejsca z klastrami (kolor wg dominującej grupy zdarzeń), trasa życia wybranej osoby (linia + numerowane przystanki). Biblioteka ładowana dopiero w przeglądarce. Tag: <MapView>.
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { GeoJSONSource, LngLatBoundsLike, Map as MlMap, MapLayerMouseEvent } from 'maplibre-gl';
import { MAP_EVENT_GROUPS } from '@rodno/shared';
import type { GeoCollection, GeoLine, GeoPoint, MapPointProps, RouteStopProps } from '~/utils/mapStyle';

type AnyCollection = GeoCollection<GeoPoint<MapPointProps> | GeoPoint<RouteStopProps> | GeoLine>;

const props = defineProps<{
  points: GeoCollection<GeoPoint<MapPointProps>>;
  route: GeoCollection<GeoLine> | null;
  stops: GeoCollection<GeoPoint<RouteStopProps>> | null;
}>();
const emit = defineEmits<{ (e: 'select', placeIdxs: number[]): void }>();

/** Klaster z najwyżej tyloma miejscami po kliknięciu od razu otwiera panel ze zdarzeniami wszystkich jego miejsc, zamiast przybliżać mapę. */
const SMALL_CLUSTER = 12;

const el = ref<HTMLDivElement | null>(null);
const failed = ref(false);
let map: MlMap | null = null;
let ready = false;
/** Ruch kamery zlecony, zanim mapa się załadowała (dane przychodzą szybciej niż styl i kafelki). */
let pending: (() => void) | null = null;

const EMPTY: AnyCollection = { type: 'FeatureCollection', features: [] };
const colorExpr = ['match', ['get', 'g'], ...MAP_EVENT_GROUPS.flatMap((g) => [g, MAP_GROUP_COLORS[g]]), MAP_GROUP_COLORS.other];

function setData(id: string, data: AnyCollection | null): void {
  if (!map || !ready) return;
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(data ?? EMPTY);
}

function addLayers(m: MlMap): void {
  m.addSource('places', {
    type: 'geojson',
    data: props.points as never,
    cluster: true,
    clusterRadius: 44,
    clusterMaxZoom: 11,
    clusterProperties: { n: ['+', ['get', 'n']] },
  });
  m.addSource('route', { type: 'geojson', data: (props.route ?? EMPTY) as never });
  m.addSource('stops', { type: 'geojson', data: (props.stops ?? EMPTY) as never });

  m.addLayer({
    id: 'route-line',
    type: 'line',
    source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#b45309', 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 },
  });
  m.addLayer({
    id: 'clusters',
    type: 'circle',
    source: 'places',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': '#f59e0b',
      'circle-opacity': 0.85,
      'circle-radius': ['step', ['get', 'n'], 14, 50, 18, 500, 23, 5000, 29],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
    },
  });
  m.addLayer({
    id: 'cluster-count',
    type: 'symbol',
    source: 'places',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': ['to-string', ['get', 'n']],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#ffffff' },
  });
  m.addLayer({
    id: 'points',
    type: 'circle',
    source: 'places',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': colorExpr as never,
      'circle-opacity': ['case', ['==', ['get', 'prec'], 'place'], 0.9, 0.4],
      'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'n']], 1, 6, 10, 14, 40, 22],
      'circle-stroke-width': 1.5,
      'circle-stroke-color': '#ffffff',
    },
  });
  m.addLayer({
    id: 'stops',
    type: 'circle',
    source: 'stops',
    paint: { 'circle-color': '#b45309', 'circle-radius': 11, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' },
  });
  m.addLayer({
    id: 'stop-labels',
    type: 'symbol',
    source: 'stops',
    layout: {
      'text-field': ['get', 'k'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: { 'text-color': '#ffffff' },
  });

  m.on('click', 'clusters', async (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    const id = f?.properties?.cluster_id as number | undefined;
    if (id === undefined || f?.geometry.type !== 'Point') return;
    const src = m.getSource('places') as GeoJSONSource;
    const center = f.geometry.coordinates as [number, number];
    const count = Number(f.properties?.point_count ?? Infinity);
    if (count <= SMALL_CLUSTER) {
      const leaves = await src.getClusterLeaves(id, SMALL_CLUSTER, 0);
      const idxs = leaves.map((l) => l.properties?.pi).filter((pi): pi is number => typeof pi === 'number');
      if (idxs.length) {
        emit('select', idxs);
        m.easeTo({ center });
        return;
      }
    }
    const zoom = await src.getClusterExpansionZoom(id);
    m.easeTo({ center, zoom: Math.min(zoom, 14) });
  });
  const pick = (e: MapLayerMouseEvent): void => {
    const pi = e.features?.[0]?.properties?.pi;
    if (typeof pi === 'number') emit('select', [pi]);
  };
  m.on('click', 'points', pick);
  m.on('click', 'stops', pick);
  for (const layer of ['clusters', 'points', 'stops']) {
    m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'));
    m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''));
  }
}

onMounted(async () => {
  try {
    const ml = await import('maplibre-gl');
    ml.setWorkerUrl(workerUrl);
    const m = new ml.Map({
      container: el.value!,
      style: MAP_STYLE_URL,
      center: [5, 48],
      zoom: 2.4,
      attributionControl: { compact: true },
    });
    m.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
    m.on('load', () => {
      addLayers(m);
      ready = true;
      setData('places', props.points);
      setData('route', props.route);
      setData('stops', props.stops);
      pending?.();
      pending = null;
    });
    map = m;
  } catch {
    failed.value = true;
  }
});

onBeforeUnmount(() => {
  map?.remove();
  map = null;
  ready = false;
  pending = null;
});

watch(() => props.points, (v) => setData('places', v));
watch(() => props.route, (v) => setData('route', v));
watch(() => props.stops, (v) => setData('stops', v));

/** Dopasuj widok do prostokąta [[zachód, południe], [wschód, północ]]. */
function fit(bounds: LngLatBoundsLike, maxZoom = 9): void {
  const run = (): void => {
    map?.fitBounds(bounds, { padding: { top: 90, bottom: 140, left: 40, right: 40 }, maxZoom, duration: 700 });
  };
  if (map && ready) run();
  else pending = run;
}

function flyTo(lng: number, lat: number, zoom = 9): void {
  const run = (): void => {
    map?.flyTo({ center: [lng, lat], zoom, duration: 700 });
  };
  if (map && ready) run();
  else pending = run;
}

defineExpose({ fit, flyTo });
</script>

<template>
  <div class="absolute inset-0">
    <div ref="el" class="h-full w-full" />
    <div v-if="failed" class="absolute inset-0 flex items-center justify-center bg-slate-50 px-4 text-center text-sm text-slate-500">
      {{ $t('map.errorMap') }}
    </div>
  </div>
</template>
