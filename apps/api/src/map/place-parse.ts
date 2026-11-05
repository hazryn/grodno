/**
 * Rozbiór brudnych nazw miejsc z GEDCOM/MyHeritage na nazwy do szukania w GeoNames i kontekst (kraj, region, hrabstwo, miejscowość „obok”). Czyste funkcje, bez I/O: słowniki krajów i regionów przychodzą z zewnątrz (`AdminDict`), żeby dało się je testować bez plików GeoNames.
 */

/** Kod regionu pierwszego rzędu (GeoNames admin1) z krajem, np. { cc: 'US', code: 'WI' }, { cc: 'PL', code: '73' }. */
export interface AdminRef {
  cc: string;
  code: string;
}

/** Hrabstwo USA (GeoNames admin2), np. Milwaukee County = US.WI.079. */
export interface Admin2Ref {
  cc: string;
  a1: string;
  a2: string;
}

export interface AdminDict {
  /** Znormalizowana nazwa kraju → ISO2. */
  countries: Map<string, string>;
  /** Znormalizowana nazwa regionu → możliwe regiony (ta sama nazwa bywa w kilku krajach). */
  admin1: Map<string, AdminRef[]>;
  /** Znormalizowana nazwa hrabstwa („milwaukee county”) → możliwe hrabstwa. */
  admin2: Map<string, Admin2Ref[]>;
  /** Dwuliterowe skróty stanów USA („wi”, „pa”). */
  usStates: Map<string, AdminRef>;
}

export interface ParsedPlace {
  /** Nazwy miejscowości do szukania, od najbardziej szczegółowej (pierwszy człon) do ogólniejszych. */
  names: string[];
  /** Miejscowości „obok” (parafia, gmina, „k.”): kotwica przy wyborze spośród miejscowości o tej samej nazwie i zapas, gdy główna nazwa nie istnieje w GeoNames. */
  hints: string[];
  /** Te ze wskazówek, które podano wprost jako miejscowość obok (parafia, gmina, „k.”, „koło”, „obok”, „pod”), a nie jako dalszy człon po przecinku: miejscowość musi leżeć blisko nich. */
  near: string[];
  countryCode: string | null;
  admin1: AdminRef | null;
  admin2: Admin2Ref | null;
  /** Człony z nazwą obiektu (cmentarz, kościół, obóz), których nie szukamy jako miejscowości. */
  facilities: string[];
  /** Kraina historyczna („Kujawy”) jako przybliżony obszar: miękka wskazówka, nie filtr. */
  region: RegionArea | null;
}

/** Przybliżony obszar krainy historycznej: środek i promień, w którym nie karzemy za odległość. */
export interface RegionArea {
  /** Stały klucz krainy (do `gazetteerId`), np. „kujawy”. */
  key: string;
  cc: string;
  lat: number;
  lng: number;
  radiusKm: number;
}

const TOKEN_ALIASES: Record<string, string> = {
  st: 'saint',
  sankt: 'saint',
  ste: 'sainte',
  mt: 'mount',
  ft: 'fort',
};

/** Normalizacja do porównań: małe litery, bez znaków diakrytycznych (także ł, ß, ø), bez interpunkcji, skróty St./Mt./Ft. rozwinięte. */
export function normalizeName(s: string): string {
  const t = s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!t) return '';
  return t
    .split(' ')
    .map((w) => TOKEN_ALIASES[w] ?? w)
    .join(' ');
}

/** Polskie nazwy województw (forma przymiotnikowa, jak w aktach i formularzach) → kod GeoNames admin1. */
export const PL_VOIVODESHIPS: Record<string, string> = {
  dolnoslaskie: '72',
  'kujawsko pomorskie': '73',
  'kuj pomorskie': '73',
  lubelskie: '75',
  lubuskie: '76',
  lodzkie: '74',
  malopolskie: '77',
  mazowieckie: '78',
  opolskie: '79',
  podkarpackie: '80',
  podlaskie: '81',
  pomorskie: '82',
  slaskie: '83',
  swietokrzyskie: '84',
  'warminsko mazurskie': '85',
  wielkopolskie: '86',
  zachodniopomorskie: '87',
};

/** Nazwy krajów spotykane w drzewach (PL/EN/DE i warianty), uzupełniane w locie angielskimi nazwami z countryInfo.txt. */
export const STATIC_COUNTRIES: Record<string, string> = {
  polska: 'PL',
  poland: 'PL',
  polen: 'PL',
  pl: 'PL',
  rp: 'PL',
  niemcy: 'DE',
  germany: 'DE',
  deutschland: 'DE',
  prusy: 'DE',
  prussia: 'DE',
  preussen: 'DE',
  usa: 'US',
  us: 'US',
  'u s a': 'US',
  'united states': 'US',
  'united states of america': 'US',
  'stany zjednoczone': 'US',
  'stany zjednoczone ameryki': 'US',
  ameryka: 'US',
  kanada: 'CA',
  canada: 'CA',
  dania: 'DK',
  denmark: 'DK',
  danmark: 'DK',
  francja: 'FR',
  france: 'FR',
  rosja: 'RU',
  russia: 'RU',
  ukraina: 'UA',
  ukraine: 'UA',
  litwa: 'LT',
  lithuania: 'LT',
  bialorus: 'BY',
  belarus: 'BY',
  czechy: 'CZ',
  austria: 'AT',
  osterreich: 'AT',
  holandia: 'NL',
  netherlands: 'NL',
  belgia: 'BE',
  belgium: 'BE',
  anglia: 'GB',
  england: 'GB',
  'wielka brytania': 'GB',
  'united kingdom': 'GB',
  szwecja: 'SE',
  sweden: 'SE',
  norwegia: 'NO',
  norway: 'NO',
  brazylia: 'BR',
  brazil: 'BR',
  argentyna: 'AR',
  australia: 'AU',
  irlandia: 'IE',
  ireland: 'IE',
  'northern ireland': 'GB',
  'irlandia polnocna': 'GB',
  scotland: 'GB',
  szkocja: 'GB',
  wales: 'GB',
};

/** Historyczne krainy bez własnego regionu w GeoNames: dają kraj i przybliżony obszar (środek, promień). Granice krain nie pokrywają się z województwami (Kujawy leżą w kujawsko-pomorskim i wielkopolskim), więc obszar jest tylko miękką wskazówką przy wyborze spośród imienniczek. */
export const REGION_AREAS: Record<string, RegionArea> = {
  kujawy: { key: 'kujawy', cc: 'PL', lat: 52.65, lng: 18.75, radiusKm: 70 },
  wielkopolska: { key: 'wielkopolska', cc: 'PL', lat: 52.3, lng: 17.2, radiusKm: 130 },
  mazowsze: { key: 'mazowsze', cc: 'PL', lat: 52.3, lng: 21.0, radiusKm: 140 },
  pomorze: { key: 'pomorze', cc: 'PL', lat: 54.1, lng: 17.8, radiusKm: 140 },
  slask: { key: 'slask', cc: 'PL', lat: 50.6, lng: 18.0, radiusKm: 150 },
  galicja: { key: 'galicja', cc: 'PL', lat: 50.0, lng: 21.0, radiusKm: 180 },
  wolyn: { key: 'wolyn', cc: 'UA', lat: 50.9, lng: 25.4, radiusKm: 150 },
  volhynia: { key: 'wolyn', cc: 'UA', lat: 50.9, lng: 25.4, radiusKm: 150 },
};

/** Słowa oznaczające obiekt, a nie miejscowość. */
const FACILITY_RE =
  /\b(cmentarz\w*|cemetery|cemetary|memorial|mausoleum|kirkegard|friedhof|church|kosciol\w*|oboz\w*|hospital|szpital\w*|kaplica)\b/;

/** Człony z ulicą/adresem. */
const STREET_RE = /\b(street|avenue|ave|road|rd|blvd|boulevard|drive|lane|aleja|plac)\b/;

/** Wskazówki „miejscowość obok”: parafia, gmina, „k.”, „koło”, „pod”. Grupa 1 = rodzaj, grupa 2 = nazwa kotwicy. Przed słowem wymagany początek albo spacja, bo `\b` w JS nie rozumie polskich liter. */
const HINT_RE = /(?:^|\s)(par|parafia|parafii|gm|gmina|gminy|k|kolo|koło|obok|pod|pow|powiat|landkreis|kreis)\s+(.+)$/i;

/** Nawias ze wskazówką: parafia, gmina, filia albo miejscowość „obok” („Leopoldowo ( pod Wieńcem )”). Inne nawiasy to notatki. */
const HINT_PAREN_RE = /(^|\s)(par|parafia|gm|gmina|filia|filiał)\b|(^|\s)(pod|k\.|k\/|kolo|koło|obok)\s/i;

/** Człon kontekstowy (powiat, Landkreis): nie szukamy go jako miejscowości. */
const CONTEXT_ONLY_RE = /^(pow|powiat|landkreis|kreis|regierungsbezirk|okreg|gubernia)\b/;

function cleanRaw(raw: string): string {
  return raw
    // Nawias z parafią, gminą albo miejscowością „obok” to wskazówka („Rzeżewo (par. ewang. Chodecz)”, „Leopoldowo ( pod Wieńcem )”), każdy inny nawias to notatka („(H: 6.oo)”).
    .replace(/\(([^)]*)\)?/g, (_m, inner: string) => (HINT_PAREN_RE.test(inner) ? `, ${inner}` : ' '))
    .replace(/(^|\s)(filiał|filia)\s+(ewang\.|ewangelicki\s+|kat\.|rz\.-kat\.)?\s*/gi, '$1par. ')
    .replace(/(^|\s)(par|parafia)\.?\s+(ewang\.|ewangelicka\s+|kat\.|rz\.-kat\.|katolicka\s+)\s*(?=\S)/gi, '$1par. ')
    .replace(/(^|\s)hrabstwo\s+([^,]+)/gi, '$1$2 County')
    .replace(/_/g, '-')
    .replace(/\?/g, ' ')
    .replace(/\b\d{2}-\d{3}\b/g, ' ') // polski kod pocztowy
    .replace(/\b\d{5}(?:-\d{4})?\b/g, ' ') // ZIP
    .replace(/\s+/g, ' ')
    .trim();
}

function lookupAdmin1(dict: AdminDict, norm: string, cc: string | null): AdminRef | null {
  const plCode = PL_VOIVODESHIPS[norm.replace(/^(woj|wojewodztwo) /, '')];
  if (plCode && (!cc || cc === 'PL')) return { cc: 'PL', code: plCode };
  const refs = dict.admin1.get(norm);
  if (!refs?.length) return null;
  if (cc) return refs.find((r) => r.cc === cc) ?? null;
  // Bez kraju akceptujemy tylko kraje, które realnie występują w drzewach (unikamy np. „Georgia” jako regionu Ugandy).
  for (const pref of ['PL', 'US', 'DE']) {
    const r = refs.find((x) => x.cc === pref);
    if (r) return r;
  }
  return null;
}

/** Rozbiera nazwę miejsca. Człony od końca to kontekst (kraj, region, hrabstwo); pozostałe to kandydaci na miejscowość. */
export function parsePlaceName(raw: string, dict: AdminDict): ParsedPlace {
  const out: ParsedPlace = { names: [], hints: [], near: [], countryCode: null, admin1: null, admin2: null, facilities: [], region: null };
  let segs = cleanRaw(raw)
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);

  // Nazwa bez przecinków („Selkirk Manitoba Canada”): odklej z końca kraj, a dopiero za nim region (bez kraju nie odklejamy, bo „Port Washington” to miejscowość, nie stan).
  const whole = segs.length === 1 ? normalizeName(segs[0]) : '';
  if (segs.length === 1 && !STATIC_COUNTRIES[whole] && !dict.countries.has(whole) && !lookupAdmin1(dict, whole, null)) {
    const words = segs[0].split(' ');
    const tail: string[] = [];
    let cc: string | null = null;
    for (let k = Math.min(4, words.length - 1); k >= 1 && !cc; k--) {
      const cand = normalizeName(words.slice(-k).join(' '));
      cc = STATIC_COUNTRIES[cand] ?? dict.countries.get(cand) ?? null;
      if (cc) tail.unshift(words.splice(-k).join(' '));
    }
    // „Chicago IL”: skrót stanu USA pisany wielkimi literami.
    const last = words[words.length - 1];
    if (!cc && words.length > 1 && /^[A-Z]{2}$/.test(last) && dict.usStates.has(last.toLowerCase())) tail.unshift(words.pop()!);
    for (let k = Math.min(3, words.length - 1); k >= 1 && cc; k--) {
      if (lookupAdmin1(dict, normalizeName(words.slice(-k).join(' ')), cc)) {
        tail.unshift(words.splice(-k).join(' '));
        break;
      }
    }
    if (tail.length) segs = [words.join(' '), ...tail];
  }

  // Kontekst od końca: każdy poziom (kraj, region, hrabstwo) zajmujemy najwyżej raz.
  const rest: string[] = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i];
    const n = normalizeName(seg);
    if (!n) continue;
    if (!out.countryCode) {
      const cc = STATIC_COUNTRIES[n] ?? dict.countries.get(n);
      if (cc) {
        out.countryCode = cc;
        continue;
      }
    }
    if (!out.admin1) {
      // Dwuliterowy skrót stanu USA („Pa”, „WI”) tylko poza pierwszym członem.
      const isAbbr = /^[a-z]{2}$/.test(n) && i > 0;
      const a1 = isAbbr
        ? !out.countryCode || out.countryCode === 'US'
          ? (dict.usStates.get(n) ?? null)
          : null
        : lookupAdmin1(dict, n, out.countryCode);
      if (a1) {
        out.admin1 = a1;
        out.countryCode ??= a1.cc;
        continue;
      }
    }
    if (!out.admin2 && /\bcounty$/.test(n)) {
      // „La Porte County” w drzewie, „LaPorte County” w GeoNames.
      const refs = dict.admin2.get(n) ?? dict.admin2.get(n.replace(/ county$/, '').replace(/ /g, '') + ' county') ?? [];
      const ref = refs.find((r) => (!out.admin1 || r.a1 === out.admin1.code) && (!out.countryCode || r.cc === out.countryCode));
      if (ref) {
        out.admin2 = ref;
        out.countryCode ??= ref.cc;
        continue;
      }
    }
    const area = REGION_AREAS[n];
    if (area) {
      out.countryCode ??= area.cc;
      if (out.countryCode === area.cc) out.region ??= area;
      continue;
    }
    rest.unshift(seg);
  }

  for (let idx = 0; idx < rest.length; idx++) {
    let seg = rest[idx];
    // Ulica: „Włocławek ul. Chopina” → „Włocławek”; człon zaczynający się od ulicy lub numeru domu odpada.
    seg = seg.replace(/\s*\bul\.?\s.*$/i, '').trim();
    const n = normalizeName(seg);
    if (!n || /^\d/.test(n) || STREET_RE.test(n)) continue;
    if (CONTEXT_ONLY_RE.test(n)) continue;
    if (FACILITY_RE.test(n)) {
      out.facilities.push(seg);
      continue;
    }
    // „Pruchnowo par. Radziejów”, „Kijewo, parafia Branno”, „Lubanie k. Nieszawy”.
    const s2 = seg.replace(/(^|\s)(par|gm|k|pow)\.\s*/gi, '$1$2 ').replace(/(^|\s)k\//gi, '$1k ');
    const m = HINT_RE.exec(s2);
    if (m) {
      const kind = m[1].toLowerCase();
      const main = s2.slice(0, m.index).trim();
      // Dopisek po myślniku to notatka: „pod Wieńcem - tartak” → „Wieńcem”.
      const hint = m[2].split(/\s+[-–]\s+/)[0].replace(/\.$/, '').trim();
      if (!main && idx === 0 && kind === 'pod') {
        // „Pod Lasem” jako cały pierwszy człon to nazwa przysiółka, nie wskazówka.
        out.names.push(seg);
        continue;
      }
      if (hint && kind !== 'pow' && kind !== 'powiat') {
        out.hints.push(hint);
        if (kind !== 'landkreis' && kind !== 'kreis') out.near.push(hint);
      }
      if (!main) {
        // „parafia Branno” albo „par. Ruski Bród” jako pierwszy człon: miejscowość = siedziba parafii lub gminy.
        if (idx === 0 && hint && /^(par|parafia|parafii|gm|gmina)$/.test(kind)) out.names.push(hint);
        continue;
      }
      seg = main;
    }
    const name = seg.replace(/^(wieś|wies|wsi|m\.|miasto|osada|folwark|woj\.)\s+/i, '').trim();
    if (!normalizeName(name)) continue;
    // Pierwszy człon to miejscowość; dalsze człony są ogólniejsze (gmina, miasto powiatowe) i służą jako zapas oraz kotwica.
    out.names.push(name);
    if (idx > 0) out.hints.push(name);
  }
  out.names = [...new Set(out.names)];
  out.hints = [...new Set(out.hints)].filter((h) => normalizeName(h) !== normalizeName(out.names[0] ?? ''));
  out.near = out.near.filter((h) => out.hints.includes(h));
  return out;
}

/** Końcówki przypadków zależnych (dopełniacz po „k.”, „koło”, „obok”, narzędnik po „pod”) i ich zamienniki w mianowniku, na nazwach już znormalizowanych (bez polskich znaków). Reguły są zgrubne: każdy wariant i tak musi istnieć w GeoNames. */
const CASE_ENDINGS: Array<[RegExp, string]> = [
  [/kiem$/, 'ek'], // Włocławkiem → Włocławek
  [/ka$/, 'ek'], // Włocławka → Włocławek
  [/ncem$/, 'niec'], // Wieńcem → Wieniec
  [/nca$/, 'niec'], // Wieńca → Wieniec
  [/owem$/, 'ow'], // Radziejowem → Radziejów
  [/owa$/, 'ow'], // Radziejowa → Radziejów
  [/ewem$/, 'ew'], // Kazimierzewem → Kazimierzew
  [/ewa$/, 'ew'], // Kazimierzewa → Kazimierzew
  [/iem$/, ''], // Toruniem → Toruń
  [/em$/, ''], // Kowalem → Kowal
  [/ia$/, 'ie'], // Lubania → Lubanie
  [/ia$/, ''], // Brześcia → Brześć, Torunia → Toruń
  [/a$/, ''], // Kowala → Kowal
  [/a$/, 'o'], // Lipna → Lipno
  [/y$/, 'a'], // Nieszawy → Nieszawa
  [/i$/, 'ia'], // Gdyni → Gdynia
  [/iego$/, 'i'], // Kujawskiego → Kujawski
  [/ego$/, 'y'], // Nowego → Nowy
];

/** Możliwe mianowniki nazwy w przypadku zależnym („Włocławka” → „wloclawek”), znormalizowane. Odmienia się każde słowo osobno („Brześcia Kujawskiego” → „brzesc kujawski”), więc wynik to iloczyn wariantów słów, najwyżej 24. */
export function nominativeVariants(name: string): string[] {
  const words = normalizeName(name).split(' ').filter(Boolean);
  if (!words.length) return [];
  let acc: string[] = [''];
  for (const w of words) {
    const forms = new Set([w]);
    if (w.length >= 4) for (const [re, rep] of CASE_ENDINGS) if (re.test(w)) forms.add(w.replace(re, rep));
    acc = acc.flatMap((a) => [...forms].map((f) => (a ? `${a} ${f}` : f))).slice(0, 24);
  }
  const self = words.join(' ');
  return acc.filter((v) => v !== self);
}
