import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { MapPrecision } from '@rodno/shared';
import { normalizeName, type AdminDict, type AdminRef, type ParsedPlace } from './place-parse';

/**
 * Indeks GeoNames w pamięci, budowany z plików zrzutu (https://download.geonames.org/export/dump/) leżących lokalnie: pełne pliki krajów (`PL.txt`, `DE.txt`, `US.txt`: wszystkie wsie), `cities500.txt` dla reszty świata oraz `admin1CodesASCII.txt`, `admin2Codes.txt`, `countryInfo.txt`. Nic nie wychodzi do sieci: nazwy miejsc z drzewa porównujemy wyłącznie z tym indeksem.
 */

export interface GeoEntry {
  id: number;
  name: string;
  lat: number;
  lng: number;
  cc: string;
  fclass: string;
  fcode: string;
  a1: string;
  a2: string;
  pop: number;
}

interface Hit {
  e: GeoEntry;
  /** Trafienie po nazwie alternatywnej (exonim, dawna nazwa), nie po głównej. */
  alt: boolean;
}

export interface GeoMatch {
  gazetteerId: string;
  /** Nazwa z GeoNames (do raportu). */
  matched: string;
  lat: number;
  lng: number;
  cc: string;
  precision: MapPrecision;
  /** Skąd wynik: główna nazwa, dalszy człon, miejscowość „obok”, hrabstwo, region albo sam kraj. */
  via: 'name' | 'fallback' | 'hint' | 'admin2' | 'admin1' | 'country';
  /** Kilka podobnie prawdopodobnych miejscowości o tej nazwie, daleko od siebie: warto sprawdzić ręcznie. */
  ambiguous: boolean;
}

/** Wiedza o drzewie z pierwszego przebiegu: które kraje dominują i gdzie leży „środek” rodziny w każdym kraju. */
export interface ResolveContext {
  prior?: Map<string, number>;
  home?: Map<string, { lat: number; lng: number }>;
}

interface Point {
  lat: number;
  lng: number;
  cc: string;
}

const KEEP_ADMIN = new Set(['ADM1', 'ADM2', 'PCLI']);
const LATIN_RE = /^[\p{Script=Latin}\s0-9'’.()-]+$/u;

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function eachLine(path: string, fn: (cols: string[]) => void): Promise<void> {
  const rl = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line || line.startsWith('#')) continue;
    fn(line.split('\t'));
  }
}

function pushMap<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}

class Centroid {
  private sums = new Map<string, [number, number, number]>();
  add(key: string, lat: number, lng: number): void {
    const s = this.sums.get(key);
    if (s) {
      s[0] += lat;
      s[1] += lng;
      s[2]++;
    } else this.sums.set(key, [lat, lng, 1]);
  }
  get(key: string): { lat: number; lng: number } | null {
    const s = this.sums.get(key);
    return s ? { lat: s[0] / s[2], lng: s[1] / s[2] } : null;
  }
}

export class GeoNamesIndex {
  readonly dict: AdminDict = { countries: new Map(), admin1: new Map(), admin2: new Map(), usStates: new Map() };
  private byName = new Map<string, Hit[]>();
  private adm1 = new Map<string, GeoEntry>();
  private adm2 = new Map<string, GeoEntry>();
  private pcli = new Map<string, GeoEntry>();
  private countryIds = new Map<string, string>();
  private ccCentroid = new Centroid();
  private a1Centroid = new Centroid();
  entries = 0;

  /** Wczytuje pliki z katalogu. `log` dostaje komunikaty postępu. */
  static async load(dir: string, log: (msg: string) => void = () => undefined): Promise<GeoNamesIndex> {
    const idx = new GeoNamesIndex();
    const need = (f: string): string => {
      const p = join(dir, f);
      if (!existsSync(p)) throw new Error(`Brak pliku GeoNames: ${p}`);
      return p;
    };

    await eachLine(need('countryInfo.txt'), (c) => {
      const cc = c[0];
      if (!cc || cc.length !== 2) return;
      idx.dict.countries.set(normalizeName(c[4]), cc);
      // Kod ISO3 („CAN”, „USA”) też bywa wpisany jako kraj; dwuliterowych nie bierzemy, bo mylą się ze skrótami stanów i słowami.
      if (c[1]?.length === 3) idx.dict.countries.set(c[1].toLowerCase(), cc);
      if (c[16]) idx.countryIds.set(cc, c[16]);
    });

    const files = readdirSync(dir).filter((f) => /^[A-Z]{2}\.txt$/.test(f));
    const full = new Set(files.map((f) => f.slice(0, 2)));
    for (const f of files) {
      log(`GeoNames: ${f}`);
      await eachLine(join(dir, f), (c) => idx.addRow(c, f.slice(0, 2) !== 'US'));
    }

    const cities = ['cities500.txt', 'cities1000.txt', 'cities5000.txt', 'cities15000.txt'].find((f) => existsSync(join(dir, f)));
    if (cities) {
      log(`GeoNames: ${cities}`);
      await eachLine(join(dir, cities), (c) => {
        if (!full.has(c[8])) idx.addRow(c, true);
      });
    } else log('GeoNames: brak pliku citiesNNN.txt, poza krajami z pełnych plików nic nie zostanie dopasowane');

    await eachLine(need('admin1CodesASCII.txt'), (c) => {
      const [cc, code] = c[0].split('.');
      if (!cc || !code) return;
      const ref: AdminRef = { cc, code };
      for (const n of new Set([normalizeName(c[1]), normalizeName(c[2])])) if (n) pushMap(idx.dict.admin1, n, ref);
      if (cc === 'US' && /^[A-Z]{2}$/.test(code)) idx.dict.usStates.set(code.toLowerCase(), ref);
    });

    await eachLine(need('admin2Codes.txt'), (c) => {
      const [cc, a1, a2] = c[0].split('.');
      if (cc !== 'US' || !a1 || !a2) return;
      for (const n of new Set([normalizeName(c[1]), normalizeName(c[2])])) if (n) pushMap(idx.dict.admin2, n, { cc, a1, a2 });
    });

    // Nazwa regionu, która jest też dużym miastem tego kraju („Lublin”), to częściej miasto: nie traktujemy jej jako regionu. Stany USA zostają, bo amerykańskie wpisy mają stały układ „miasto, hrabstwo, stan, kraj” („Franklin County, Washington, United States”).
    for (const [key, refs] of idx.dict.admin1) {
      const big = (idx.byName.get(key) ?? []).filter((h) => !h.alt && h.e.fclass === 'P' && h.e.pop >= 100_000);
      const kept = refs.filter((r) => r.cc === 'US' || !big.some((h) => h.e.cc === r.cc));
      if (kept.length) idx.dict.admin1.set(key, kept);
      else idx.dict.admin1.delete(key);
    }
    return idx;
  }

  private addRow(c: string[], withAlternates: boolean): void {
    const fclass = c[6];
    const fcode = c[7];
    if (fclass !== 'P' && !(fclass === 'A' && KEEP_ADMIN.has(fcode))) return;
    const e: GeoEntry = {
      id: Number(c[0]),
      // Kopia napisu: wycinek z linii trzymałby w pamięci całą linię z setkami nazw alternatywnych (V8 sliced string), razem ponad 0,5 GB.
      name: c[1].length >= 13 ? Buffer.from(c[1]).toString() : c[1],
      lat: Number(c[4]),
      lng: Number(c[5]),
      cc: c[8],
      fclass,
      fcode,
      a1: c[10] ?? '',
      a2: c[11] ?? '',
      pop: Number(c[14]) || 0,
    };
    if (!Number.isFinite(e.lat) || !Number.isFinite(e.lng)) return;
    this.entries++;
    if (fclass === 'A') {
      if (fcode === 'ADM1') {
        this.adm1.set(`${e.cc}.${e.a1}`, e);
        // Nazwy regionów w lokalnych językach („Rheinland-Pfalz”, „Województwo mazowieckie”) do rozpoznawania kontekstu.
        for (const alt of (c[3] ?? '').split(',')) {
          if (alt && LATIN_RE.test(alt)) pushMap(this.dict.admin1, normalizeName(alt), { cc: e.cc, code: e.a1 });
        }
      } else if (fcode === 'ADM2') this.adm2.set(`${e.cc}.${e.a1}.${e.a2}`, e);
      else if (fcode === 'PCLI') this.pcli.set(e.cc, e);
    } else {
      this.ccCentroid.add(e.cc, e.lat, e.lng);
      this.a1Centroid.add(`${e.cc}.${e.a1}`, e.lat, e.lng);
    }
    const primary = new Set([normalizeName(c[1]), normalizeName(c[2])]);
    for (const n of primary) if (n) pushMap(this.byName, n, { e, alt: false });
    // Nazwy alternatywne: exonimy i dawne nazwy („Leslau” = Włocławek, „New York” = New York City). W USA tylko dla większych miejscowości, bo drobnych są setki tysięcy.
    if ((withAlternates || e.pop >= 10_000) && fclass === 'P' && c[3]) {
      const alts = new Set<string>();
      for (const alt of c[3].split(',')) {
        if (!alt || !LATIN_RE.test(alt)) continue;
        const n = normalizeName(alt);
        if (n && !primary.has(n)) alts.add(n);
      }
      for (const n of alts) pushMap(this.byName, n, { e, alt: true });
    }
  }

  /** Najlepsza miejscowość dla rozebranej nazwy: główna nazwa, dalsze człony, miejscowość „obok”, a gdy nic z tego, to hrabstwo, region albo kraj. */
  resolve(p: ParsedPlace, ctx: ResolveContext = {}): GeoMatch | null {
    const anchor = this.anchorFor(p, ctx);
    for (let i = 0; i < p.names.length; i++) {
      const m = this.pickPlace(p.names[i], p, i === 0 ? anchor : null, ctx);
      if (m) return { ...m, via: i === 0 ? 'name' : 'fallback' };
    }
    if (p.names.length && anchor) {
      // Miejscowości nie ma w GeoNames (przysiółek, folwark): stawiamy ją w parafii/gminie, którą znamy.
      return { ...this.toMatch(anchor.e, 'place'), via: 'hint', ambiguous: false };
    }
    if (p.admin2) {
      const e = this.adm2.get(`${p.admin2.cc}.${p.admin2.a1}.${p.admin2.a2}`);
      if (e) return { ...this.toMatch(e, 'region'), via: 'admin2', ambiguous: false };
    }
    if (p.admin1) {
      const e = this.adm1.get(`${p.admin1.cc}.${p.admin1.code}`);
      if (e) return { ...this.toMatch(e, 'region'), via: 'admin1', ambiguous: false };
      const c = this.a1Centroid.get(`${p.admin1.cc}.${p.admin1.code}`);
      if (c) return { gazetteerId: `${p.admin1.cc}.${p.admin1.code}`, matched: `${p.admin1.cc}.${p.admin1.code}`, ...c, cc: p.admin1.cc, precision: 'region', via: 'admin1', ambiguous: false };
    }
    if (p.countryCode) {
      const e = this.pcli.get(p.countryCode);
      if (e) return { ...this.toMatch(e, 'country'), via: 'country', ambiguous: false };
      const c = this.ccCentroid.get(p.countryCode);
      if (c) {
        const id = this.countryIds.get(p.countryCode) ?? p.countryCode;
        return { gazetteerId: id, matched: p.countryCode, ...c, cc: p.countryCode, precision: 'country', via: 'country', ambiguous: false };
      }
    }
    return null;
  }

  private toMatch(e: GeoEntry, precision: MapPrecision): Omit<GeoMatch, 'via' | 'ambiguous'> {
    return { gazetteerId: String(e.id), matched: e.name, lat: e.lat, lng: e.lng, cc: e.cc, precision };
  }

  private candidates(name: string, p: ParsedPlace): Hit[] {
    const key = normalizeName(name);
    if (!key) return [];
    const isCounty = /\bcounty$/.test(key);
    let hits = (this.byName.get(key) ?? []).filter((h) => (isCounty ? h.e.fcode === 'ADM2' : h.e.fclass === 'P'));
    // „Cook, Illinois” bez słowa County: w USA spróbuj hrabstwa, gdy nie ma takiej miejscowości.
    if (!hits.length && !isCounty && (p.countryCode === 'US' || p.admin1?.cc === 'US')) {
      hits = (this.byName.get(`${key} county`) ?? []).filter((h) => h.e.fcode === 'ADM2');
    }
    if (p.countryCode) hits = hits.filter((h) => h.e.cc === p.countryCode);
    if (p.admin1) hits = hits.filter((h) => h.e.cc !== p.admin1!.cc || h.e.a1 === p.admin1!.code);
    return hits;
  }

  private score(h: Hit, p: ParsedPlace, anchor: Point | null, ctx: ResolveContext): number {
    const { e } = h;
    let s = h.alt ? 0 : 1.5;
    if (e.fcode === 'PPLX') s -= 3;
    else if (e.fcode === 'PPLH' || e.fcode === 'PPLQ' || e.fcode === 'PPLW') s -= 2;
    s += Math.log10(e.pop + 1) * 0.8;
    if (p.admin2 && e.a1 === p.admin2.a1 && e.a2 === p.admin2.a2) s += 4;
    if (!p.countryCode) s += ctx.prior?.get(e.cc) ?? 0;
    if (anchor && anchor.cc === e.cc) s -= distanceKm(anchor, e) / 15;
    else {
      const home = ctx.home?.get(e.cc);
      // Kara za odległość od „środka” rodziny jest ograniczona, żeby duże miasto (St. Louis) nie przegrało z dalekim imiennikiem.
      // Kraj bez żadnej pewnej miejscowości w drzewie dostaje karę jak najdalsze miejsce w znanym kraju.
      if (home) s -= Math.min(2, distanceKm(home, e) / 100);
      else if (ctx.home?.size) s -= 2;
    }
    return s;
  }

  private best(hits: Hit[], p: ParsedPlace, anchor: Point | null, ctx: ResolveContext): { e: GeoEntry; ambiguous: boolean } | null {
    if (!hits.length) return null;
    const scored = hits.map((h) => ({ h, s: this.score(h, p, anchor, ctx) })).sort((a, b) => b.s - a.s);
    const top = scored[0];
    const rival = scored.find((x) => x.h.e.id !== top.h.e.id && distanceKm(x.h.e, top.h.e) > 25);
    return { e: top.h.e, ambiguous: !!rival && top.s - rival.s < 0.75 };
  }

  /** Goła nazwa (bez kraju) w kraju, który w drzewie prawie nie występuje, musi być dużym miastem: „Branno” to nie szwedzkie Brännö. */
  private dropRareCountries(hits: Hit[], p: ParsedPlace, ctx: ResolveContext): Hit[] {
    if (p.countryCode || !ctx.prior) return hits;
    return hits.filter((h) => (ctx.prior!.get(h.e.cc) ?? 0) >= 0.1 || h.e.pop >= 50_000);
  }

  /** Kotwica: pierwsza wskazówka (parafia, gmina, „k.”, dalszy człon), którą da się znaleźć. */
  private anchorFor(p: ParsedPlace, ctx: ResolveContext): { e: GeoEntry } | null {
    for (const hint of p.hints) {
      const b = this.best(this.dropRareCountries(this.candidates(hint, p), p, ctx), p, null, ctx);
      if (b && b.e.fclass === 'P') return { e: b.e };
    }
    return null;
  }

  private pickPlace(name: string, p: ParsedPlace, anchor: { e: GeoEntry } | null, ctx: ResolveContext): Omit<GeoMatch, 'via'> | null {
    let hits = this.candidates(name, p);
    // Kotwica (parafia, gmina, miasto obok) wyznacza kraj, gdy nazwa go nie podaje: „Dolina, Włocławek” to nie Dolina we Włoszech.
    if (anchor && !p.countryCode) {
      const same = hits.filter((h) => h.e.cc === anchor.e.cc);
      if (same.length) hits = same;
    }
    if (!anchor) hits = this.dropRareCountries(hits, p, ctx);
    const b = this.best(hits, p, anchor?.e ?? null, ctx);
    if (!b) return null;
    return { ...this.toMatch(b.e, b.e.fclass === 'P' ? 'place' : 'region'), ambiguous: b.ambiguous };
  }
}
