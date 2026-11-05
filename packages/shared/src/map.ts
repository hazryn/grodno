import type { Sex } from './sex.js';

/** Dokładność współrzędnych miejsca: miejscowość, region (województwo, stan, hrabstwo) albo sam kraj. */
export type MapPrecision = 'place' | 'region' | 'country';

/** Grupa zdarzeń na mapie (kolor markera, filtr). */
export type MapEventGroup = 'birth' | 'marriage' | 'residence' | 'migration' | 'death' | 'burial' | 'other';

export const MAP_EVENT_GROUPS: MapEventGroup[] = ['birth', 'marriage', 'residence', 'migration', 'death', 'burial', 'other'];

const GROUP_BY_TAG: Record<string, MapEventGroup> = {
  BIRT: 'birth',
  CHR: 'birth',
  BAPM: 'birth',
  MARR: 'marriage',
  ENGA: 'marriage',
  MARB: 'marriage',
  MARL: 'marriage',
  RESI: 'residence',
  CENS: 'residence',
  EMIG: 'migration',
  IMMI: 'migration',
  NATU: 'migration',
  DEAT: 'death',
  BURI: 'burial',
  CREM: 'burial',
};

/** Grupa mapy dla znacznika GEDCOM (nieznane typy trafiają do „inne”). */
export function mapEventGroup(tag: string): MapEventGroup {
  return GROUP_BY_TAG[tag] ?? 'other';
}

/** Kolejność w trasie życia, gdy brak roku: urodzenie na początku, śmierć i pochówek na końcu. */
export function mapEventRank(tag: string): number {
  const g = mapEventGroup(tag);
  return g === 'birth' ? 0 : g === 'death' ? 8 : g === 'burial' ? 9 : 5;
}

export interface MapPlaceDto {
  id: string;
  name: string;
  lat: number;
  lng: number;
  precision: MapPrecision;
}

export interface MapPersonDto {
  id: string;
  name: string;
  sex: Sex;
  lifespan: string | null;
}

/**
 * Zdarzenie na mapie w zwartej postaci (krotka zamiast obiektu, bo zdarzeń są dziesiątki tysięcy): [indeks osoby w `people`, indeks miejsca w `places`, znacznik GEDCOM, rok lub null, data jak w źródle lub null, 1 = miejsce przybliżone (np. pochówek na cmentarzu bez współrzędnych pokazany w miejscu śmierci)].
 */
export type MapEventTuple = [number, number, string, number | null, string | null, 0 | 1];

export interface MapData {
  places: MapPlaceDto[];
  people: MapPersonDto[];
  events: MapEventTuple[];
  /** Zdarzenia z jakimkolwiek miejscem vs. te, które udało się umieścić na mapie. */
  stats: { withPlace: number; located: number };
}
