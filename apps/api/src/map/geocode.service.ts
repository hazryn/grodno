import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { MapPrecision } from '@rodno/shared';
import { GeoNamesIndex, type GeoMatch, type ResolveContext } from './geonames';
import { parsePlaceName, type ParsedPlace } from './place-parse';

export interface GeocodeOptions {
  /** Tylko raport, bez zapisu do bazy. */
  dryRun?: boolean;
  /** Przelicz też miejsca geokodowane wcześniej z GeoNames (ręcznie ustawionych współrzędnych nigdy nie ruszamy). */
  force?: boolean;
}

export interface GeocodeItem {
  /** Id istniejącego miejsca albo null dla nazwy wpisanej tylko w zdarzeniu (bez placeId). */
  placeId: string | null;
  name: string;
  events: number;
  match: GeoMatch | null;
  /** Miejsce miało już współrzędne z GeoNames (przeliczane przy --force). */
  wasGeonames?: boolean;
}

export interface GeocodeReport {
  tree: string;
  /** Miejsca z tabeli `places` do geokodowania (bez współrzędnych, a z --force także te z GeoNames). */
  places: number;
  /** Nazwy ze zdarzeń bez placeId, które pasują do istniejącego miejsca (bez względu na wielkość liter). */
  eventNamesMatchedToPlaces: number;
  /** Nazwy ze zdarzeń bez placeId bez odpowiednika w `places` (dla dopasowanych powstaną nowe miejsca). */
  eventNamesNew: number;
  matched: Record<MapPrecision, number>;
  unmatched: number;
  /** Zdarzenia (wagi) w podziale jak wyżej. */
  eventsMatched: Record<MapPrecision, number>;
  eventsUnmatched: number;
  ambiguous: GeocodeItem[];
  unmatchedItems: GeocodeItem[];
  matchedItems: GeocodeItem[];
  updated: number;
  inserted: number;
  /** Miejsca, którym przy --force usunięto nieaktualne współrzędne z GeoNames. */
  cleared: number;
}

interface PlaceRow {
  id: string;
  name: string;
  lat: number | null;
  gazetteerSource: string | null;
}

const LABEL = 'Geokodowanie miejsc (GeoNames, offline)';

/**
 * Geokodowanie offline miejsc drzewa na podstawie lokalnego zrzutu GeoNames. Nazwy nie opuszczają serwera. Zapis w jednej transakcji oznaczonej `rodno.action = places.geocode`, więc w historii zmian to jeden zestaw, który da się cofnąć.
 */
@Injectable()
export class GeocodeService {
  private readonly logger = new Logger(GeocodeService.name);

  constructor(private readonly ds: DataSource) {}

  async run(treeName: string, geonamesDir: string, opts: GeocodeOptions = {}): Promise<GeocodeReport> {
    const tree = (await this.ds.query(`SELECT id FROM trees WHERE name = $1`, [treeName]))[0] as { id: string } | undefined;
    if (!tree) throw new Error(`Nie ma drzewa "${treeName}"`);

    const places: PlaceRow[] = await this.ds.query(
      `SELECT id, name, lat, "gazetteerSource" FROM places WHERE "treeId" = $1`,
      [tree.id],
    );
    const counts: Array<{ placeId: string | null; placeName: string | null; n: string }> = await this.ds.query(
      `SELECT "placeId", btrim("placeName") AS "placeName", count(*) AS n
         FROM events
        WHERE "treeId" = $1 AND ("placeId" IS NOT NULL OR nullif(btrim("placeName"), '') IS NOT NULL)
        GROUP BY 1, 2`,
      [tree.id],
    );

    const byLower = new Map<string, PlaceRow>();
    for (const p of places) if (!byLower.has(p.name.trim().toLowerCase())) byLower.set(p.name.trim().toLowerCase(), p);
    const placeEvents = new Map<string, number>();
    const newNames = new Map<string, { name: string; events: number }>();
    const matchedNames = new Set<string>();
    for (const c of counts) {
      const n = Number(c.n);
      if (c.placeId) {
        placeEvents.set(c.placeId, (placeEvents.get(c.placeId) ?? 0) + n);
        continue;
      }
      const key = c.placeName!.toLowerCase();
      const existing = byLower.get(key);
      if (existing) {
        matchedNames.add(key);
        placeEvents.set(existing.id, (placeEvents.get(existing.id) ?? 0) + n);
      } else {
        const cur = newNames.get(key);
        if (cur) cur.events += n;
        else newNames.set(key, { name: c.placeName!, events: n });
      }
    }

    const targets = places.filter((p) => p.lat === null || (opts.force && p.gazetteerSource === 'geonames'));
    const items: GeocodeItem[] = [
      ...targets.map((p) => ({ placeId: p.id, name: p.name, events: placeEvents.get(p.id) ?? 0, match: null, wasGeonames: p.gazetteerSource === 'geonames' })),
      ...[...newNames.values()].map((v) => ({ placeId: null, name: v.name, events: v.events, match: null })),
    ];

    const index = await GeoNamesIndex.load(geonamesDir, (m) => this.logger.log(m));
    this.logger.log(`GeoNames: ${index.entries} wpisów w indeksie, ${items.length} nazw do geokodowania`);

    // Przebieg 1 bez założeń po wszystkich nazwach drzewa (także już geokodowanych, żeby ponowne uruchomienie dla kilku nowych miejsc miało ten sam kontekst), przebieg 2 dla nazw do zapisu, z wiedzą o drzewie (dominujące kraje, środek rodziny w każdym kraju).
    const allNames = [...places.map((p) => p.name), ...[...newNames.values()].map((v) => v.name)];
    const allParsed = allNames.map((n) => parsePlaceName(n, index.dict));
    const ctx = this.contextFrom(allParsed, allParsed.map((p) => index.resolve(p)));
    for (const it of items) it.match = index.resolve(parsePlaceName(it.name, index.dict), ctx);

    const report = this.report(treeName, targets.length, matchedNames.size, newNames.size, items);
    if (!opts.dryRun) {
      Object.assign(report, await this.save(tree.id, items));
    }
    return report;
  }

  /** Udział krajów wśród nazw bez podanego kraju, które w pierwszym przebiegu dały jednoznaczny wynik (gołe „Chodecz” w polskim drzewie to raczej Polska), oraz mediana położenia miejscowości w każdym kraju. */
  private contextFrom(parsed: ParsedPlace[], first: Array<GeoMatch | null>): ResolveContext {
    const weight = new Map<string, number>();
    const pts = new Map<string, { lat: number[]; lng: number[] }>();
    first.forEach((m, i) => {
      if (!m) return;
      if (!parsed[i].countryCode && !m.ambiguous) weight.set(m.cc, (weight.get(m.cc) ?? 0) + 1);
      if (m.precision === 'place' && !m.ambiguous) {
        const p = pts.get(m.cc) ?? { lat: [], lng: [] };
        p.lat.push(m.lat);
        p.lng.push(m.lng);
        pts.set(m.cc, p);
      }
    });
    const max = Math.max(1, ...weight.values());
    const prior = new Map([...weight].map(([cc, w]) => [cc, (3 * w) / max]));
    const median = (xs: number[]): number => {
      const s = [...xs].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };
    const home = new Map([...pts].filter(([, p]) => p.lat.length >= 3).map(([cc, p]) => [cc, { lat: median(p.lat), lng: median(p.lng) }]));
    return { prior, home };
  }

  private report(tree: string, places: number, matchedToPlaces: number, newNames: number, items: GeocodeItem[]): GeocodeReport {
    const zero = (): Record<MapPrecision, number> => ({ place: 0, region: 0, country: 0 });
    const r: GeocodeReport = {
      tree,
      places,
      eventNamesMatchedToPlaces: matchedToPlaces,
      eventNamesNew: newNames,
      matched: zero(),
      unmatched: 0,
      eventsMatched: zero(),
      eventsUnmatched: 0,
      ambiguous: [],
      unmatchedItems: [],
      matchedItems: [],
      updated: 0,
      inserted: 0,
      cleared: 0,
    };
    for (const it of items) {
      if (it.match) {
        r.matched[it.match.precision]++;
        r.eventsMatched[it.match.precision] += it.events;
        r.matchedItems.push(it);
        if (it.match.ambiguous) r.ambiguous.push(it);
      } else {
        r.unmatched++;
        r.eventsUnmatched += it.events;
        r.unmatchedItems.push(it);
      }
    }
    const byEvents = (a: GeocodeItem, b: GeocodeItem): number => b.events - a.events || a.name.localeCompare(b.name);
    r.unmatchedItems.sort(byEvents);
    r.ambiguous.sort(byEvents);
    r.matchedItems.sort(byEvents);
    return r;
  }

  /** Zapis w jednej transakcji: aktualizacja istniejących miejsc i nowe miejsca dla dopasowanych nazw ze zdarzeń. Zdarzeń nie zmieniamy: mapa łączy je z miejscem po nazwie. */
  private async save(treeId: string, items: GeocodeItem[]): Promise<{ updated: number; inserted: number; cleared: number }> {
    const upd = items.filter((it) => it.placeId && it.match);
    // Przy --force miejsce wcześniej dopasowane z GeoNames, którego teraz nie da się dopasować, traci stare współrzędne.
    const clear = items.filter((it) => it.placeId && !it.match && it.wasGeonames);
    const ins = items.filter((it) => !it.placeId && it.match);
    return this.ds.transaction(async (m) => {
      await m.query(`SELECT set_config('rodno.action', 'places.geocode', true), set_config('rodno.label', $1, true)`, [LABEL]);
      let updated = 0;
      let inserted = 0;
      let cleared = 0;
      if (upd.length) {
        const res = await m.query(
          `UPDATE places p
              SET lat = v.lat, lng = v.lng, "countryCode" = v.cc, "gazetteerSource" = 'geonames', "gazetteerId" = v.gid, "geoPrecision" = v.prec
             FROM unnest($1::uuid[], $2::float8[], $3::float8[], $4::varchar[], $5::varchar[], $6::varchar[]) AS v(id, lat, lng, cc, gid, prec)
            WHERE p.id = v.id
              AND (p.lat IS DISTINCT FROM v.lat OR p.lng IS DISTINCT FROM v.lng OR p."gazetteerId" IS DISTINCT FROM v.gid OR p."geoPrecision" IS DISTINCT FROM v.prec)`,
          [
            upd.map((it) => it.placeId),
            upd.map((it) => it.match!.lat),
            upd.map((it) => it.match!.lng),
            upd.map((it) => it.match!.cc),
            upd.map((it) => it.match!.gazetteerId),
            upd.map((it) => it.match!.precision),
          ],
        );
        updated = Number(res?.[1] ?? 0);
      }
      if (clear.length) {
        const res = await m.query(
          `UPDATE places SET lat = NULL, lng = NULL, "countryCode" = NULL, "gazetteerSource" = NULL, "gazetteerId" = NULL, "geoPrecision" = NULL
            WHERE id = ANY($1::uuid[]) AND "gazetteerSource" = 'geonames'`,
          [clear.map((it) => it.placeId)],
        );
        cleared = Number(res?.[1] ?? 0);
      }
      if (ins.length) {
        const res: unknown[] = await m.query(
          `INSERT INTO places ("treeId", name, town, lat, lng, "countryCode", "gazetteerSource", "gazetteerId", "geoPrecision")
           SELECT $1, v.name, v.town, v.lat, v.lng, v.cc, 'geonames', v.gid, v.prec
             FROM unnest($2::varchar[], $3::varchar[], $4::float8[], $5::float8[], $6::varchar[], $7::varchar[], $8::varchar[]) AS v(name, town, lat, lng, cc, gid, prec)
           ON CONFLICT ("treeId", name) DO NOTHING
           RETURNING id`,
          [
            treeId,
            ins.map((it) => it.name),
            ins.map((it) => it.name.split(',')[0].trim() || null),
            ins.map((it) => it.match!.lat),
            ins.map((it) => it.match!.lng),
            ins.map((it) => it.match!.cc),
            ins.map((it) => it.match!.gazetteerId),
            ins.map((it) => it.match!.precision),
          ],
        );
        inserted = res.length;
      }
      return { updated, inserted, cleared };
    });
  }
}
