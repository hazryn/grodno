import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { formatPersonName, type Locale, type MapData, type MapEventTuple, type MapPrecision, type PersonName, type Sex } from '@rodno/shared';

interface EventRow {
  i: string | null;
  f: string | null;
  t: string;
  s: number | null;
  r: string | null;
  p: string | null;
}

interface PlaceRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
  prec: string | null;
}

/**
 * Dane mapy rodzinnej: wszystkie zdarzenia drzewa z miejscem, które ma współrzędne, w zwartej postaci (kilka zapytań na całe drzewo, bez N+1). Zdarzenia z samą nazwą miejsca (bez placeId) łączymy z miejscem po nazwie, bez względu na wielkość liter, tak jak robi to edycja zdarzeń.
 */
@Injectable()
export class MapService {
  constructor(private readonly ds: DataSource) {}

  async load(treeId: string, locale: Locale): Promise<MapData> {
    const [events, placeRows, peopleRows, partnerRows] = await Promise.all([
      this.ds.query(
        `WITH pl AS (
           SELECT DISTINCT ON (lower(name)) lower(name) AS k, id
             FROM places
            WHERE "treeId" = $1
            ORDER BY lower(name), (lat IS NULL), id
         )
         SELECT e."individualId" AS i, e."partnershipId" AS f, e.type AS t, e."sortKey" AS s, e.date->>'raw' AS r,
                COALESCE(e."placeId", pl.id) AS p
           FROM events e
           LEFT JOIN pl ON e."placeId" IS NULL AND pl.k = lower(btrim(e."placeName"))
          WHERE e."treeId" = $1
            AND (e."placeId" IS NOT NULL OR nullif(btrim(e."placeName"), '') IS NOT NULL)`,
        [treeId],
      ) as Promise<EventRow[]>,
      this.ds.query(
        `SELECT id, name, lat, lng, "geoPrecision" AS prec FROM places WHERE "treeId" = $1 AND lat IS NOT NULL AND lng IS NOT NULL`,
        [treeId],
      ) as Promise<PlaceRow[]>,
      this.ds.query(
        `SELECT id, names, sex, lifespan FROM individuals WHERE "treeId" = $1 AND "deletedAt" IS NULL`,
        [treeId],
      ) as Promise<Array<{ id: string; names: PersonName[]; sex: Sex; lifespan: string | null }>>,
      this.ds.query(
        `SELECT id, "partnerAId" AS a, "partnerBId" AS b FROM partnerships WHERE "treeId" = $1 AND "deletedAt" IS NULL`,
        [treeId],
      ) as Promise<Array<{ id: string; a: string | null; b: string | null }>>,
    ]);

    const placeById = new Map(placeRows.map((p) => [p.id, p]));
    const partners = new Map(partnerRows.map((p) => [p.id, [p.a, p.b].filter((x): x is string => !!x)]));
    const personRow = new Map(peopleRows.map((p) => [p.id, p]));

    const out: MapData = { places: [], people: [], events: [], stats: { withPlace: events.length, located: 0 } };
    const placeIdx = new Map<string, number>();
    const personIdx = new Map<string, number>();
    const placeOf = (id: string): number => {
      let i = placeIdx.get(id);
      if (i === undefined) {
        const p = placeById.get(id)!;
        i = out.places.length;
        out.places.push({ id: p.id, name: p.name, lat: p.lat, lng: p.lng, precision: (p.prec as MapPrecision | null) ?? 'place' });
        placeIdx.set(id, i);
      }
      return i;
    };
    const personOf = (id: string): number | null => {
      let i = personIdx.get(id);
      if (i === undefined) {
        const p = personRow.get(id);
        if (!p) return null;
        i = out.people.length;
        out.people.push({ id: p.id, name: formatPersonName(p.names, locale), sex: p.sex, lifespan: p.lifespan });
        personIdx.set(id, i);
      }
      return i;
    };

    // Miejsce śmierci osoby: zapas dla pochówku na cmentarzu, którego nie da się zlokalizować (sama nazwa cmentarza).
    const deathPlace = new Map<string, string>();
    for (const e of events) if (e.t === 'DEAT' && e.i && e.p && placeById.has(e.p)) deathPlace.set(e.i, e.p);

    const located = new Set<EventRow>();
    for (const e of events) {
      let pid = e.p && placeById.has(e.p) ? e.p : null;
      let approx: 0 | 1 = 0;
      if (!pid && (e.t === 'BURI' || e.t === 'CREM') && e.i && deathPlace.has(e.i)) {
        pid = deathPlace.get(e.i)!;
        approx = 1;
      }
      if (!pid) continue;
      const year = e.s ? Math.floor(e.s / 10000) : null;
      const owners = e.i ? [e.i] : e.f ? (partners.get(e.f) ?? []) : [];
      for (const owner of owners) {
        const pi = personOf(owner);
        if (pi === null) continue;
        // Data równa samemu rokowi nic nie wnosi: oszczędzamy bajty przy dziesiątkach tysięcy zdarzeń.
        const raw = e.r && e.r !== String(year) ? e.r : null;
        const tuple: MapEventTuple = [pi, placeOf(pid), e.t, year, raw, approx];
        out.events.push(tuple);
        located.add(e);
      }
    }
    out.stats.located = located.size;
    return out;
  }
}
