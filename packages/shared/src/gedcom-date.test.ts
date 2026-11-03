import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGedcomDate,
  gedcomDateSortKey,
  gedcomDateYear,
  gedcomDateCovers,
  gedcomDatesCompatible,
  gedcomYearLabel,
  formatGedcomDatePl,
} from './gedcom-date.js';

test('exact full date', () => {
  const d = parseGedcomDate('12 MAY 1900');
  assert.equal(d?.kind, 'exact');
  assert.deepEqual(d?.date, { day: 12, month: 5, year: 1900 });
  assert.equal(gedcomDateSortKey(d), 19000512);
  assert.equal(gedcomDateYear(d), 1900);
});

test('year only', () => {
  const d = parseGedcomDate('1850');
  assert.equal(d?.kind, 'exact');
  assert.deepEqual(d?.date, { year: 1850 });
  assert.equal(gedcomDateYear(d), 1850);
});

test('month + year', () => {
  const d = parseGedcomDate('MAR 1912');
  assert.deepEqual(d?.date, { month: 3, year: 1912 });
});

test('about', () => {
  const d = parseGedcomDate('ABT 1900');
  assert.equal(d?.kind, 'about');
  assert.equal(gedcomDateYear(d), 1900);
  assert.equal(formatGedcomDatePl(d), 'ok. 1900');
});

test('before / after', () => {
  assert.equal(parseGedcomDate('BEF 1800')?.kind, 'before');
  assert.equal(parseGedcomDate('AFT 1800')?.kind, 'after');
});

test('between range', () => {
  const d = parseGedcomDate('BET 1900 AND 1910');
  assert.equal(d?.kind, 'between');
  assert.equal(d?.date?.year, 1900);
  assert.equal(d?.end?.year, 1910);
});

test('from..to period', () => {
  const d = parseGedcomDate('FROM 1939 TO 1945');
  assert.equal(d?.kind, 'period');
  assert.equal(d?.date?.year, 1939);
  assert.equal(d?.end?.year, 1945);
});

test('empty / null', () => {
  assert.equal(parseGedcomDate(''), null);
  assert.equal(parseGedcomDate(null), null);
  assert.equal(gedcomDateSortKey(null), null);
});

test('unparseable falls back to unknown but keeps raw', () => {
  const d = parseGedcomDate('jakiś czas temu');
  assert.equal(d?.raw, 'jakiś czas temu');
  assert.ok(d?.kind === 'unknown' || d?.kind === 'exact');
});

test('covers: empty, same raw, more precise exact date', () => {
  const full = parseGedcomDate('18 APR 1976');
  const year = parseGedcomDate('1976');
  assert.equal(gedcomDateCovers(full, null), true);
  assert.equal(gedcomDateCovers(null, full), false);
  assert.equal(gedcomDateCovers(full, parseGedcomDate('18 apr 1976')), true);
  assert.equal(gedcomDateCovers(full, year), true);
  assert.equal(gedcomDateCovers(year, full), false);
  assert.equal(gedcomDateCovers(full, parseGedcomDate('1977')), false);
  assert.equal(gedcomDateCovers(full, parseGedcomDate('19 APR 1976')), false);
});

test('covers: different kinds and phrases do not match', () => {
  assert.equal(gedcomDateCovers(parseGedcomDate('1900'), parseGedcomDate('ABT 1900')), false);
  assert.equal(gedcomDateCovers(parseGedcomDate('ABT 1900'), parseGedcomDate('ABT 1900')), true);
  assert.equal(gedcomDateCovers(parseGedcomDate('BET 1900 AND 1910'), parseGedcomDate('BET 1900 AND 1911')), false);
  assert.equal(gedcomDateCovers(parseGedcomDate('(przed wojną)'), parseGedcomDate('(po wojnie)')), false);
});

test('compatible: one empty or one covers the other', () => {
  assert.equal(gedcomDatesCompatible(null, parseGedcomDate('21 JUN 1986')), true);
  assert.equal(gedcomDatesCompatible(parseGedcomDate('1986'), parseGedcomDate('21 JUN 1986')), true);
  assert.equal(gedcomDatesCompatible(parseGedcomDate('22 DEC 1982'), parseGedcomDate('21 JUN 1986')), false);
});

test('year label: approximate and bounded years get a prefix', () => {
  assert.equal(gedcomYearLabel(parseGedcomDate('18 APR 1976')), '1976');
  assert.equal(gedcomYearLabel(parseGedcomDate('ABT 1818')), 'ok. 1818');
  assert.equal(gedcomYearLabel(parseGedcomDate('EST 1818'), 'en'), 'c. 1818');
  assert.equal(gedcomYearLabel(parseGedcomDate('BEF 1850')), 'przed 1850');
  assert.equal(gedcomYearLabel(parseGedcomDate('BET 1866 AND 1878')), '1866/1878');
  assert.equal(gedcomYearLabel(null), null);
});
