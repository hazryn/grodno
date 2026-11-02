import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRedundantCoupleEvent } from './event-types.js';
import { parseGedcomDate } from './gedcom-date.js';
import type { EventDto } from './domain.js';

const place = (name: string): EventDto['place'] => ({ id: '', name, town: null, type: null, parentId: null, lat: null, lng: null, countryCode: null });

function ev(over: Partial<EventDto>): EventDto {
  return { id: 'x', ownerType: 'individual', type: 'MARR', date: null, place: null, value: null, participants: [], partnershipId: null, ...over };
}

const pairMarr = ev({ ownerType: 'family', partnershipId: 'p1', date: parseGedcomDate('18 APR 1976') });

test('personal MARR with the same date as the pair MARR is redundant', () => {
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('18 APR 1976') }), [pairMarr]), true);
  assert.equal(isRedundantCoupleEvent(ev({ date: null }), [pairMarr]), true);
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('1976') }), [pairMarr]), true);
});

test('personal event that adds information stays visible', () => {
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('18 APR 1976'), place: place('Kraków') }), [pairMarr]), false);
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('18 APR 1976'), value: 'ślub kościelny' }), [pairMarr]), false);
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('18 APR 1976'), participants: [{ id: 'a', individualId: null, name: 'Jan', role: 'witness', sortOrder: 0 }] }), [pairMarr]), false);
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('20 APR 1976') }), [pairMarr]), false);
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('18 APR 1976') }), [{ ...pairMarr, date: parseGedcomDate('1976') }]), false);
});

test('only couple types without partnership, matched against pair events of the same type', () => {
  assert.equal(isRedundantCoupleEvent(ev({ type: 'DIV', date: parseGedcomDate('18 APR 1976') }), [pairMarr]), false);
  assert.equal(isRedundantCoupleEvent(ev({ type: 'BIRT', date: parseGedcomDate('18 APR 1976') }), [{ ...pairMarr, type: 'BIRT' }]), false);
  assert.equal(isRedundantCoupleEvent(ev({ partnershipId: 'p1', date: parseGedcomDate('18 APR 1976') }), [pairMarr]), false);
  assert.equal(isRedundantCoupleEvent(ev({ date: parseGedcomDate('18 APR 1976') }), []), false);
});
