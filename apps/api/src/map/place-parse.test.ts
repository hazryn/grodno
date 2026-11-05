import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeName, parsePlaceName, type AdminDict } from './place-parse';

/** Minimalny słownik zamiast plików GeoNames. */
function dict(): AdminDict {
  return {
    countries: new Map([
      ['canada', 'CA'],
      ['germany', 'DE'],
    ]),
    admin1: new Map([
      ['wisconsin', [{ cc: 'US', code: 'WI' }]],
      ['pennsylvania', [{ cc: 'US', code: 'PA' }]],
      ['illinois', [{ cc: 'US', code: 'IL' }]],
      ['indiana', [{ cc: 'US', code: 'IN' }]],
      ['manitoba', [{ cc: 'CA', code: '03' }]],
      ['rheinland pfalz', [{ cc: 'DE', code: '08' }]],
    ]),
    admin2: new Map([
      ['milwaukee county', [{ cc: 'US', a1: 'WI', a2: '079' }]],
      ['lake county', [{ cc: 'US', a1: 'IN', a2: '089' }, { cc: 'US', a1: 'IL', a2: '097' }]],
    ]),
    usStates: new Map([
      ['pa', { cc: 'US', code: 'PA' }],
      ['wi', { cc: 'US', code: 'WI' }],
    ]),
  };
}

test('normalizeName: Polish letters, punctuation and abbreviations', () => {
  assert.equal(normalizeName('Włocławek'), 'wloclawek');
  assert.equal(normalizeName('ŁÓDŹ'), 'lodz');
  assert.equal(normalizeName("St. Mary's"), 'saint marys');
  assert.equal(normalizeName('Kujawsko_pomorskie'), 'kujawsko pomorskie');
  assert.equal(normalizeName('Øster Assels'), 'oster assels');
  assert.equal(normalizeName('Mt. Pleasant'), 'mount pleasant');
});

test('parse: postal code and street are dropped', () => {
  const p = parsePlaceName('Włocławek 87-800 ul. Chopina', dict());
  assert.deepEqual(p.names, ['Włocławek']);
  assert.equal(p.countryCode, null);
  assert.deepEqual(parsePlaceName('Nysa, ul. Złotogłowicka', dict()).names, ['Nysa']);
});

test('parse: voivodeship and country give context, notes in brackets are ignored', () => {
  const p = parsePlaceName('Sędzin, woj. kujawsko-pomorskie, Polska, (H: 6.oo)', dict());
  assert.deepEqual(p.names, ['Sędzin']);
  assert.equal(p.countryCode, 'PL');
  assert.deepEqual(p.admin1, { cc: 'PL', code: '73' });
  assert.deepEqual(parsePlaceName('Włocławek, Kujawsko_pomorskie, Poland', dict()).admin1, { cc: 'PL', code: '73' });
});

test('parse: parish, commune and "k." become anchors', () => {
  const a = parsePlaceName('Pruchnowo par. Radziejów', dict());
  assert.deepEqual(a.names, ['Pruchnowo']);
  assert.deepEqual(a.hints, ['Radziejów']);

  const b = parsePlaceName('Kijewo, parafia Branno', dict());
  assert.deepEqual(b.names, ['Kijewo']);
  assert.deepEqual(b.hints, ['Branno']);

  const c = parsePlaceName('Stefanowo, gm. Sompolno (pow. koniński)', dict());
  assert.deepEqual(c.names, ['Stefanowo']);
  assert.deepEqual(c.hints, ['Sompolno']);

  const d = parsePlaceName('Lubanie k. Nieszawy', dict());
  assert.deepEqual(d.names, ['Lubanie']);
  assert.deepEqual(d.hints, ['Nieszawy']);

  assert.deepEqual(parsePlaceName('wieś Płowki, parafia Broniewo', dict()).names, ['Płowki']);
  assert.deepEqual(parsePlaceName('parafia Branno', dict()).names, ['Branno']);
  assert.deepEqual(parsePlaceName('par. Ruski Bród, woj. Mazowieckie', dict()).names, ['Ruski Bród']);
});

test('parse: a word that only looks like "k" inside a name is not a hint', () => {
  assert.deepEqual(parsePlaceName('Bąk Nowy', dict()).names, ['Bąk Nowy']);
});

test('parse: US county, state and country', () => {
  const p = parsePlaceName('Milwaukee, Milwaukee County, Wisconsin, United States', dict());
  assert.deepEqual(p.names, ['Milwaukee']);
  assert.equal(p.countryCode, 'US');
  assert.deepEqual(p.admin1, { cc: 'US', code: 'WI' });
  assert.deepEqual(p.admin2, { cc: 'US', a1: 'WI', a2: '079' });

  const lake = parsePlaceName('Crown Point, Lake County, Indiana, United States', dict());
  assert.deepEqual(lake.admin2, { cc: 'US', a1: 'IN', a2: '089' });

  const addr = parsePlaceName('2123 North Spaulding Avenue, Cook, Illinois, USA', dict());
  assert.deepEqual(addr.names, ['Cook']);
  assert.deepEqual(addr.admin1, { cc: 'US', code: 'IL' });

  const abbr = parsePlaceName('notrona, Pa', dict());
  assert.deepEqual(abbr.names, ['notrona']);
  assert.deepEqual(abbr.admin1, { cc: 'US', code: 'PA' });
});

test('parse: region or country alone has no town', () => {
  const p = parsePlaceName('Wisconsin, United States', dict());
  assert.deepEqual(p.names, []);
  assert.deepEqual(p.admin1, { cc: 'US', code: 'WI' });
  const pl = parsePlaceName('Poland', dict());
  assert.deepEqual(pl.names, []);
  assert.equal(pl.countryCode, 'PL');
  assert.equal(parsePlaceName('Dubielewo, Kujawy, Polska', dict()).countryCode, 'PL');
});

test('parse: cemetery names are facilities, not towns', () => {
  const p = parsePlaceName('Saint Adalberts Cemetery', dict());
  assert.deepEqual(p.names, []);
  assert.deepEqual(p.facilities, ['Saint Adalberts Cemetery']);
  assert.deepEqual(parsePlaceName('cmentarz parafialny w Wieńcu', dict()).names, []);
});

test('parse: country and region at the end of a name without commas', () => {
  const p = parsePlaceName('Selkirk Manitoba Canada', dict());
  assert.deepEqual(p.names, ['Selkirk']);
  assert.equal(p.countryCode, 'CA');
  assert.deepEqual(p.admin1, { cc: 'CA', code: '03' });
  assert.deepEqual(parsePlaceName('Port Washington', dict()).names, ['Port Washington']);
});

test('parse: German district is context, later segments are fallbacks', () => {
  const p = parsePlaceName('Treis, Landkreis Cochem-Zell, Rheinland-Pfalz, Germany', dict());
  assert.deepEqual(p.names, ['Treis']);
  assert.deepEqual(p.admin1, { cc: 'DE', code: '08' });

  const g = parsePlaceName('Gogółkowo, Żnin, Bydgoszcz, Poland', dict());
  assert.deepEqual(g.names, ['Gogółkowo', 'Żnin', 'Bydgoszcz']);
  assert.deepEqual(g.hints, ['Żnin', 'Bydgoszcz']);
});

test('parse: parish in brackets is a hint, other brackets are notes', () => {
  const p = parsePlaceName('Rzeżewo (par. ewang. Chodecz)', dict());
  assert.deepEqual(p.names, ['Rzeżewo']);
  assert.deepEqual(p.hints, ['Chodecz']);
  const f = parsePlaceName('Świątkowice (filiał ewang. Kowal, par. Chodecz)', dict());
  assert.deepEqual(f.names, ['Świątkowice']);
  assert.deepEqual(f.hints, ['Kowal', 'Chodecz']);
});

test('parse: Polish "hrabstwo" and US state abbreviation without comma', () => {
  assert.deepEqual(parsePlaceName('Hrabstwo Milwaukee', dict()).admin2, { cc: 'US', a1: 'WI', a2: '079' });
  const c = parsePlaceName('Chicago PA', dict());
  assert.deepEqual(c.names, ['Chicago']);
  assert.deepEqual(c.admin1, { cc: 'US', code: 'PA' });
});

test('parse: a multi-word country is not split into a shorter country', () => {
  const d = dict();
  d.countries.set('papua new guinea', 'PG');
  d.countries.set('guinea', 'GN');
  const p = parsePlaceName('Papua New Guinea', d);
  assert.equal(p.countryCode, 'PG');
  assert.deepEqual(p.names, []);
});
