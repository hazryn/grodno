import type { MapEventGroup } from '@rodno/shared';

/** Kolory grup zdarzeń na mapie (markery, legenda, trasa). Czytelne na jasnym podkładzie OpenFreeMap. */
export const MAP_GROUP_COLORS: Record<MapEventGroup, string> = {
  birth: '#16a34a',
  marriage: '#db2777',
  residence: '#2563eb',
  migration: '#9333ea',
  death: '#475569',
  burial: '#92400e',
  other: '#d97706',
};

/** Darmowy styl wektorowy bez klucza API. */
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** Normalizacja do wyszukiwania osób: małe litery, bez polskich znaków. */
export function foldText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Minimalne typy GeoJSON (pakiet @types/geojson jest tylko zależnością maplibre-gl, niewidoczną z aplikacji). */
export type GeoPoint<P> = { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] }; properties: P };
export type GeoLine = { type: 'Feature'; geometry: { type: 'LineString'; coordinates: Array<[number, number]> }; properties: Record<string, never> };
export type GeoCollection<F> = { type: 'FeatureCollection'; features: F[] };

/** Miejsce na mapie po filtrach: indeks w MapData.places, liczba zdarzeń, dominująca grupa, dokładność. */
export type MapPointProps = { pi: number; n: number; g: string; prec: string };

/** Przystanek trasy życia: indeks miejsca i numer(y) kolejności („1, 4”). */
export type RouteStopProps = { pi: number; k: string };
